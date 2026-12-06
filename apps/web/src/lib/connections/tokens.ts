/**
 * C1 (D-conn1): the access token of a linked app, for code only (ToolCtx.authFetch). Opens the sealed token set,
 * refreshes it when less than 60 s are left (refresh_token grant), saves the new set sealed, and marks the link
 * `expired` when the refresh fails. PRIVACY (R2): a token is never logged, returned to the AI or put in an error text.
 *
 * The store is a seam (`ConnStore`): `dbStore(tx)` in the app (RLS tx), an in-memory store in tests.
 */
import {
  deleteConnection, getConnection, listConnections, openTokens, replaceTokens, saveTokens, setConnectionConfig, setStatus, touchConnection,
  type ConnectionInfo, type ConnectionRow, type Tx,
} from "@orchesh/db";
import { tokenSetOf, zTokenAnswer, type ConnectionStatus, type TokenSet } from "@orchesh/shared";
import { revokeToken, tokenCall } from "./oauth";
import { providerById } from "./registry";

export const REFRESH_MARGIN_MS = 60_000;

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
}

export const dbStore = (tx: Tx): ConnStore => ({
  get: (p) => getConnection(tx, p),
  list: () => listConnections(tx),
  saveTokens: (p, t, m) => saveTokens(tx, p, t, m),
  replaceTokens: (r, t) => replaceTokens(tx, r, t),
  setStatus: (p, s) => setStatus(tx, p, s),
  remove: (p) => deleteConnection(tx, p),
  touch: (p) => touchConnection(tx, p),
  setConfig: (p, c) => setConnectionConfig(tx, p, c),
});

/** Why a token is not there. The words for the user come from CONNECTOR_TERMS; no token is ever in the message. */
export class ConnectionError extends Error {
  constructor(readonly why: "not_connected" | "expired" | "not_set_up") {
    super(`connection ${why}`);
    this.name = "ConnectionError";
  }
}

type Opts = { env?: Record<string, string | undefined>; fetch?: typeof fetch; now?: number };

/** The access token for `provider` (store seam). Refreshes it when it ends in less than 60 s. */
export async function accessTokenIn(store: ConnStore, provider: string, o: Opts = {}): Promise<string> {
  const row = await store.get(provider);
  if (!row || row.status === "revoked" || row.status === "error") throw new ConnectionError("not_connected");
  if (row.status === "expired") throw new ConnectionError("expired");
  const tokens = await openTokens(row);
  const now = o.now ?? Date.now();
  if (tokens.expires_at === undefined || tokens.expires_at - now >= REFRESH_MARGIN_MS) return tokens.access_token;

  const p = providerById(provider);
  const env = o.env ?? process.env;
  const clientId = p ? env[p.clientIdEnv] : undefined;
  const clientSecret = p ? env[p.clientSecretEnv] : undefined;
  if (!p || !clientId || !clientSecret) throw new ConnectionError("not_set_up");
  if (!tokens.refresh_token) {
    await store.setStatus(provider, "expired");
    throw new ConnectionError("expired");
  }
  const body = new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token, client_id: clientId, client_secret: clientSecret });
  const a = zTokenAnswer.safeParse(await tokenCall(p, body, o.fetch ?? fetch));
  if (!a.success) {
    await store.setStatus(provider, "expired");
    throw new ConnectionError("expired");
  }
  const fresh = tokenSetOf(a.data, now, tokens);
  await store.replaceTokens(row, fresh);
  return fresh.access_token;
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
