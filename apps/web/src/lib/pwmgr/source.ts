/**
 * Feature #12 (lane/pwmgr): the password-manager login sources, for code only. Connect / test / disconnect for the
 * settings page, and the one lookup the login fill uses (training.ts, D-cc1): for a site login, the matching item's
 * user name and password, exactly where the vault's saved password would come from.
 *
 * PRIVACY (R2): a manager's token is opened here (openPmSecret) and given only to its adapter's fetch. A found
 * password lives in memory until the caller puts it in the ONE `secret_fill` / `do` frame. Nothing here logs, audits
 * or returns a token or a value in a message: errors are code words (PmWhy).
 *
 * Network calls never run inside a database transaction: the token is read in one short RLS transaction (the
 * caller's runner), the manager is asked after it commits.
 */
import {
  deletePmSource, getLoginSource, getPmSource, listPmSources, openPmSecret, savePmSource, setPmStatus, touchPmSource,
  type LoginSource, type PmSourceInfo, type Tx,
} from "@orchesh/db";
import { McpError, checkResolved, type Lookup } from "../connections/mcp";
import { bitwarden } from "./bitwarden";
import { onepassword } from "./onepassword";
import { PM_PROVIDERS, PmError, type PmAdapter, type PmConn, type PmConnectInput, type PmLogin, type PmProvider, type PmWhy } from "./types";

/** Every adapter, in the order a login is looked up when several are connected. */
export const PM_ADAPTERS: Readonly<Record<PmProvider, PmAdapter>> = { bitwarden, "1password": onepassword };

export const isPmProvider = (p: unknown): p is PmProvider => typeof p === "string" && (PM_PROVIDERS as readonly string[]).includes(p);

/** Runs `fn` in one RLS transaction of the user (withUser / withRequestUser) and commits it. */
export type PmRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

type Deps = { fetch?: typeof fetch; timeoutMs?: number; lookup?: Lookup };

/**
 * A manager on the owner's own machine (`bw serve` on localhost) is reached only outside production with
 * FINORCH_PM_ALLOW_LOCAL=1 (dev, the bench). In production every server must be a public https name.
 */
export const pmAllowLocal = (): boolean => process.env.NODE_ENV !== "production" && process.env.FINORCH_PM_ALLOW_LOCAL === "1";

/**
 * No SSRF: before EVERY call the manager's server address is checked again and its name resolved; a private, local
 * or link-local address (169.254.169.254, 10.x, ::1 …) is refused (the MCP rule, D-rev14). Throws PmError.
 */
// shortcut: same DNS-rebinding gap as connections/mcp.ts checkMcpUrl (checked, then fetch resolves again) — upgrade: pin the checked address with an undici Agent connect.lookup
export async function checkPmServer(url: string | undefined, d: Deps = {}): Promise<void> {
  if (!url) throw new PmError("bad_input");
  try {
    await checkResolved(url, { allowLocal: pmAllowLocal(), ...(d.lookup ? { lookup: d.lookup } : {}) });
  } catch (e) {
    throw new PmError(e instanceof McpError && e.why === "no_answer" ? "unreachable" : "bad_input");
  }
}

// shortcut: tests swap the manager's fetch through this one module seam (bench rows run the real training code) — upgrade: pass deps through the Live run context
let testFetch: typeof fetch | undefined;
/** Tests only (NODE_ENV=test): every manager call goes to `f` (a fake; never a real account). Undefined = real fetch. */
export function setPmFetchForTests(f: typeof fetch | undefined): void {
  if (process.env.NODE_ENV !== "test") throw new Error("setPmFetchForTests is for tests only");
  testFetch = f;
}
const callOpts = (d: Deps) => ({ fetch: d.fetch ?? testFetch ?? fetch, timeoutMs: d.timeoutMs ?? 8000 });

const whyOf = (e: unknown): PmWhy => (e instanceof PmError ? e.why : "unreachable");

/** The settings list (no secret). */
export const listSources = (tx: Tx): Promise<PmSourceInfo[]> => listPmSources(tx);

/** Is any manager connected (no network; for the explorer's value list)? */
export const hasPmSource = async (tx: Tx): Promise<boolean> => (await listPmSources(tx)).some((s) => s.status === "connected");

/**
 * Connect: the form is checked by the adapter, one live call proves the credentials work, then they are sealed and
 * saved. Nothing is saved when the test fails.
 */
export async function connectSource(run: PmRunner, provider: unknown, input: PmConnectInput, d: Deps = {}): Promise<{ ok: true; label: string } | { ok: false; why: PmWhy }> {
  if (!isPmProvider(provider)) return { ok: false, why: "bad_input" };
  const a = PM_ADAPTERS[provider];
  let parsed;
  try {
    parsed = a.parseConnect(input);
  } catch (e) {
    return { ok: false, why: whyOf(e) === "unreachable" ? "bad_input" : whyOf(e) };
  }
  try {
    await checkPmServer(a.server(parsed.config), d);
    const t = await a.test({ secret: parsed.secret, config: parsed.config }, callOpts(d));
    const label = (t.label ?? parsed.label).slice(0, 120);
    await run((tx) => savePmSource(tx, provider, parsed.secret, { config: parsed.config, label }));
    return { ok: true, label };
  } catch (e) {
    return { ok: false, why: whyOf(e) };
  } finally {
    parsed.secret = {}; // drop the plain credentials from memory as soon as they are sealed
  }
}

/** Opens one connected source (its own short transaction). Null when there is none. */
async function openSource(run: PmRunner, provider: PmProvider): Promise<PmConn | null> {
  return run(async (tx) => {
    const row = await getPmSource(tx, provider);
    if (!row) return null;
    return { secret: await openPmSecret(row), config: { ...row.config } };
  });
}

/** Test again (settings [Test]): marks the source connected / error. */
export async function testSource(run: PmRunner, provider: unknown, d: Deps = {}): Promise<{ ok: true } | { ok: false; why: PmWhy }> {
  if (!isPmProvider(provider)) return { ok: false, why: "bad_input" };
  const conn = await openSource(run, provider).catch(() => null);
  if (!conn) return { ok: false, why: "not_found" };
  try {
    await checkPmServer(PM_ADAPTERS[provider].server(conn.config), d);
    const t = await PM_ADAPTERS[provider].test(conn, callOpts(d));
    await run((tx) => setPmStatus(tx, provider, "connected", t.label));
    return { ok: true };
  } catch (e) {
    if (whyOf(e) === "unauthorized") await run((tx) => setPmStatus(tx, provider, "error")); // a server that is down stays connected
    return { ok: false, why: whyOf(e) };
  } finally {
    conn.secret = {};
  }
}

/** Disconnect: the row and its sealed token are deleted (nothing to tell the manager: the token is the owner's). */
export async function disconnectSource(tx: Tx, provider: unknown): Promise<boolean> {
  return isPmProvider(provider) ? deletePmSource(tx, provider) : false;
}

/** What a lookup found: one login, several the code cannot tell apart, or none. */
export type PmFound = { login: PmLogin; provider: PmProvider } | "ambiguous" | null;

const LOOKUP_MS = 20_000; // one bound for a whole lookup (every call of every manager)
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * THE lookup for a site login: the first connected manager (PM_ADAPTERS order) with logins for `pageUrl`'s site.
 * `wantUser` (the user name this login already uses: typed earlier in the run, or the vault's) picks among them by
 * equality (code, never the AI); not among them = none. Several logins and no `wantUser` = "ambiguous" (a CA firm's
 * clients on one portal): never the first one blindly. A manager that refuses its token is marked `error` and skipped;
 * one that does not answer is skipped.
 */
export async function pmLoginFor(run: PmRunner, pageUrl: string, d: Deps & { wantUser?: string | null } = {}): Promise<PmFound> {
  const rows = await run((tx) => listPmSources(tx)).catch(() => [] as PmSourceInfo[]);
  const deadline = Date.now() + LOOKUP_MS;
  for (const provider of PM_PROVIDERS) {
    if (!rows.some((r) => r.provider === provider && r.status === "connected")) continue;
    const conn = await openSource(run, provider).catch(() => null);
    if (!conn) continue;
    try {
      await checkPmServer(PM_ADAPTERS[provider].server(conn.config), d);
      const all = (await PM_ADAPTERS[provider].findLogins(conn, pageUrl, { ...callOpts(d), deadline })).filter((x) => x.password && x.password.length <= 4096);
      if (!all.length) continue;
      const pick = d.wantUser ? all.filter((x) => same(x.username, d.wantUser)) : all;
      if (!pick.length) continue;
      const users = new Set(pick.map((x) => x.username?.trim().toLowerCase() ?? ""));
      const pws = new Set(pick.map((x) => x.password));
      if (users.size > 1 || pws.size > 1) return "ambiguous";
      await run((tx) => touchPmSource(tx, provider)).catch(() => undefined);
      return { login: pick[0]!, provider };
    } catch (e) {
      if (whyOf(e) === "unauthorized") await run((tx) => setPmStatus(tx, provider, "error")).catch(() => undefined);
    } finally {
      conn.secret = {};
    }
  }
  return null;
}

// shortcut: the user name code typed for a run's login is remembered in this process's memory (bounded) so the
// password comes from the same account — upgrade: keep it (hash + source) on the run's loop state
const TYPED_USER = new Map<string, string>();
const TYPED_MAX = 5000;
const typedKey = (runId: string, host: string) => `${runId}|${host.toLowerCase()}`;
function rememberUser(runId: string, host: string, user: string) {
  if (TYPED_USER.size >= TYPED_MAX) TYPED_USER.delete(TYPED_USER.keys().next().value!);
  TYPED_USER.set(typedKey(runId, host), user.slice(0, 4096));
}

/**
 * D-cc1 + #12: the value one login needs (`pick`: the user name the AI named, or the gate's password), with BOTH
 * values of a login from ONE source and ONE account (never the vault's user name with a manager's password):
 * - the source that wins (users.settings.loginSource) is used when it has this login; else the other one;
 * - the vault "has" a login when it holds the site's password (`vaultPassword`);
 * - a manager's account is the one whose user name equals the one already typed in this run (or the vault's user
 *   name); several accounts and none known = null: the user is asked (the user name card), never a guess.
 * The manager is asked only when needed (the vault wins and has it: no call). PRIVACY: values stay in memory only.
 */
export async function loginValue(
  run: PmRunner, userId: string,
  o: { runId: string; host: string; pageUrl: string; pick: "password" | "username"; vaultUser: () => Promise<string | null>; vaultPassword: () => Promise<string | null> },
  d: Deps = {},
): Promise<string | null> {
  const pref: LoginSource = await run((tx) => getLoginSource(tx, userId)).catch(() => "vault" as const);
  const vUser = await o.vaultUser();
  const typed = TYPED_USER.get(typedKey(o.runId, o.host)) ?? null;
  const want = o.pick === "password" ? (typed ?? vUser) : vUser;
  const vault = async (): Promise<string | null> => {
    if (o.pick === "username") return vUser;
    // The vault's password belongs to the vault's account: not used when the typed user name came from elsewhere.
    return typed && vUser && !same(typed, vUser) ? null : o.vaultPassword();
  };
  const fromPm = async (): Promise<string | null | "ambiguous"> => {
    const f = await pmLoginFor(run, o.pageUrl, { ...d, wantUser: want });
    if (f === "ambiguous") return f;
    if (!f) return null;
    return o.pick === "password" ? f.login.password : (f.login.username && f.login.username.length <= 4096 ? f.login.username : null);
  };
  let v: string | null;
  if (pref === "vault") {
    const hasVault = (await o.vaultPassword()) !== null;
    const pm = hasVault ? null : await fromPm();
    v = pm === "ambiguous" ? null : (pm ?? (await vault()));
  } else {
    const pm = await fromPm();
    v = pm === "ambiguous" ? null : (pm ?? (await vault()));
  }
  if (o.pick === "username" && v) rememberUser(o.runId, o.host, v);
  return v;
}

// shortcut: per-process rate limit for connect / test (no shared store) — upgrade: the app's shared rate limiter
const TRIES = new Map<string, number[]>();
/** At most 10 connect / test calls per user in 10 minutes (each one reaches an outside server). */
export function pmRateOk(userId: string, now = Date.now()): boolean {
  const recent = (TRIES.get(userId) ?? []).filter((t) => now - t < 600_000);
  if (recent.length >= 10) { TRIES.set(userId, recent); return false; }
  recent.push(now);
  if (TRIES.size > 10_000) TRIES.delete(TRIES.keys().next().value!);
  TRIES.set(userId, recent);
  return true;
}

/** The one name the AI may type a manager's user name with (R2: it names it, code types it). */
export const PM_USERNAME_NAME = "session.username";
