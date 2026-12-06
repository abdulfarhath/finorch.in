/**
 * C1 (D-conn1): the access token of a linked app, for code only (ToolCtx.authFetch). Opens the sealed token set,
 * refreshes it when less than 60 s are left (refresh_token grant), saves the new set sealed, and marks the link
 * `expired` when the app says the grant is dead. PRIVACY (R2): a token is never logged, returned to the AI or put in
 * an error text.
 *
 * D-rev13: a refresh runs under a row lock (`ConnStore.locked`: SELECT … FOR UPDATE, its own short transaction in
 * the outside-a-transaction store) and reads the row again: when another request refreshed it meanwhile, that token
 * is used and no second refresh is sent. Only a 400/401 `invalid_grant` marks the link `expired`; a timeout, a 5xx or
 * a network error is "the app did not answer" and the link stays connected.
 *
 * The store is a seam (`ConnStore`): `dbStore(tx)` in a caller's RLS tx, `runnerStore(run)` with one short tx per
 * call (a send after Yes runs outside any tx), an in-memory store in tests.
 */
import {
  deleteConnection, getConnection, listConnections, openTokens, replaceTokens, saveTokens, setConnectionConfig, setStatus, touchConnection,
  type ConnectionInfo, type ConnectionRow, type Tx,
} from "@orchesh/db";
import { tokenSetOf, zTokenAnswer, type ConnectionStatus, type TokenSet } from "@orchesh/shared";
import { revokeToken, tokenRequest } from "./oauth";
import { providerById } from "./registry";

export const REFRESH_MARGIN_MS = 60_000;

/** What a refresh may do with the locked row. */
export type LockedConn = Pick<ConnStore, "get" | "replaceTokens" | "setStatus">;

export interface ConnStore {
  get(provider: string): Promise<ConnectionRow | null>;
  list(): Promise<ConnectionInfo[]>;
  saveTokens(provider: string, tokens: TokenSet, meta: { scopes: readonly string[]; accountLabel: string | null; config?: Record<string, unknown> }): Promise<string>;
  replaceTokens(row: { id: string }, tokens: TokenSet): Promise<void>;
  setStatus(provider: string, status: ConnectionStatus): Promise<void>;
  remove(provider: string): Promise<boolean>;
  touch(provider: string): Promise<void>;
  /** C4: the provider's settings (no secrets). */
  setConfig(provider: string, config: Record<string, unknown>): Promise<void>;
  /** Runs `fn` with the link's row locked (its `get` reads FOR UPDATE); what `fn` writes is kept when it returns. */
  locked<T>(provider: string, fn: (s: LockedConn) => Promise<T>): Promise<T>;
}

const lockedIn = (tx: Tx): LockedConn => ({
  get: (p) => getConnection(tx, p, { forUpdate: true }),
  replaceTokens: (r, t) => replaceTokens(tx, r, t),
  setStatus: (p, s) => setStatus(tx, p, s),
});

/** The store inside the caller's transaction (the lock holds until that transaction ends). */
export const dbStore = (tx: Tx): ConnStore => ({
  get: (p) => getConnection(tx, p),
  list: () => listConnections(tx),
  saveTokens: (p, t, m) => saveTokens(tx, p, t, m),
  replaceTokens: (r, t) => replaceTokens(tx, r, t),
  setStatus: (p, s) => setStatus(tx, p, s),
  remove: (p) => deleteConnection(tx, p),
  touch: (p) => touchConnection(tx, p),
  setConfig: (p, c) => setConnectionConfig(tx, p, c),
  locked: (_p, fn) => fn(lockedIn(tx)),
});

/** Runs `fn` in a new RLS transaction of the user and commits it (withUser / withRequestUser). */
export type TxRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** D-rev13: the store for code that runs outside a transaction: each call (and each refresh) commits on its own. */
export const runnerStore = (run: TxRunner): ConnStore => ({
  get: (p) => run((tx) => getConnection(tx, p)),
  list: () => run((tx) => listConnections(tx)),
  saveTokens: (p, t, m) => run((tx) => saveTokens(tx, p, t, m)),
  replaceTokens: (r, t) => run((tx) => replaceTokens(tx, r, t)),
  setStatus: (p, s) => run((tx) => setStatus(tx, p, s)),
  remove: (p) => run((tx) => deleteConnection(tx, p)),
  touch: (p) => run((tx) => touchConnection(tx, p)),
  setConfig: (p, c) => run((tx) => setConnectionConfig(tx, p, c)),
  locked: (_p, fn) => run((tx) => fn(lockedIn(tx))),
});

/**
 * Why a token is not there. The words for the user come from CONNECTOR_TERMS; no token is ever in the message.
 * `unavailable` (D-rev13): the app's token endpoint did not answer (timeout, 5xx, network); the link stays connected.
 */
export class ConnectionError extends Error {
  constructor(readonly why: "not_connected" | "expired" | "not_set_up" | "unavailable") {
    super(`connection ${why}`);
    this.name = "ConnectionError";
  }
}

type Opts = { env?: Record<string, string | undefined>; fetch?: typeof fetch; now?: number };
type Why = ConnectionError["why"];

/**
 * The access token for `provider` (store seam). Refreshes it when it ends in less than 60 s, or (D-rev13) when
 * `failed` names the token the app just refused with a 401 and the row still holds that token.
 */
export async function accessTokenIn(store: ConnStore, provider: string, o: Opts & { failed?: string } = {}): Promise<string> {
  const row = await store.get(provider);
  const bad = whyNot(row);
  if (bad) throw new ConnectionError(bad);
  const now = o.now ?? Date.now();
  const stale = (t: TokenSet) => (o.failed !== undefined ? t.access_token === o.failed : t.expires_at !== undefined && t.expires_at - now < REFRESH_MARGIN_MS);
  const tokens = await openTokens(row!);
  if (!stale(tokens)) return tokens.access_token;

  const p = providerById(provider);
  const env = o.env ?? process.env;
  const clientId = p ? env[p.clientIdEnv] : undefined;
  const clientSecret = p ? env[p.clientSecretEnv] : undefined;
  if (!p && o.failed !== undefined) {
    // A link with no refresh grant (C4: a custom MCP server's pasted token) whose token the app refused: it ended.
    await store.setStatus(provider, "expired");
    throw new ConnectionError("expired");
  }
  if (!p || !clientId || !clientSecret) throw new ConnectionError("not_set_up");
  // The locked part returns its answer (never throws on purpose), so what it wrote (expired / new tokens) commits.
  const r = await store.locked(provider, async (s): Promise<{ token: string } | { why: Why }> => {
    const cur = await s.get(provider);
    const no = whyNot(cur);
    if (no) return { why: no };
    const t = await openTokens(cur!);
    if (!stale(t)) return { token: t.access_token }; // another request refreshed it while this one waited
    if (!t.refresh_token) {
      await s.setStatus(provider, "expired");
      return { why: "expired" };
    }
    const body = new URLSearchParams({ ...p.refreshParams, grant_type: "refresh_token", refresh_token: t.refresh_token, client_id: clientId, client_secret: clientSecret });
    const ans = await tokenRequest(p, body, o.fetch ?? fetch);
    if (!ans.ok) {
      if (!ans.invalidGrant) return { why: "unavailable" };
      await s.setStatus(provider, "expired");
      return { why: "expired" };
    }
    const a = zTokenAnswer.safeParse(ans.json);
    if (!a.success) return { why: "unavailable" };
    const fresh = tokenSetOf(a.data, now, t);
    await s.replaceTokens(cur!, fresh);
    return { token: fresh.access_token };
  });
  if ("why" in r) throw new ConnectionError(r.why);
  return r.token;
}

function whyNot(row: ConnectionRow | null): Why | null {
  if (!row || row.status === "revoked" || row.status === "error") return "not_connected";
  if (row.status === "expired") return "expired";
  return null;
}

/** The fixed C1 interface: the access token of `provider` for the transaction's user. */
export const accessToken = (tx: Tx, provider: string): Promise<string> => accessTokenIn(dbStore(tx), provider);

/**
 * Disconnect: tells the app to end the token when it has a revoke URL (best effort: a failed revoke still removes the
 * link here), then deletes the row. True when there was a link.
 */
export async function disconnectIn(store: ConnStore, provider: string, o: Opts = {}): Promise<boolean> {
  const row = await store.get(provider);
  if (!row) return false;
  const p = providerById(provider);
  if (p?.revokeUrl) {
    const t = await openTokens(row).catch(() => null);
    if (t) await revokeToken(p, t.refresh_token ?? t.access_token, o.env ?? process.env, o.fetch ?? fetch);
  }
  return store.remove(provider);
}
