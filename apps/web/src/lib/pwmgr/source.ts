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
import { textHash } from "@orchesh/snapshot";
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

const LOOKUP_MS = 20_000; // one bound for a whole lookup (every call of every manager)
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
/** A user name's comparison key: a hash of its trimmed lower-case text (what code remembers; never the name). */
const userKey = (u: string) => textHash(u.trim().toLowerCase());

/**
 * THE lookup for a site: the logins of the first connected manager (PM_ADAPTERS order) that has any for `pageUrl`'s
 * site, best match first (match.ts siteMatches: every item that matches, not only the top tier). A manager that
 * refuses its token is marked `error` and skipped; one that does not answer is skipped. [] = none.
 */
export async function pmLoginsFor(run: PmRunner, pageUrl: string, d: Deps = {}): Promise<PmLogin[]> {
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
      await run((tx) => touchPmSource(tx, provider)).catch(() => undefined);
      return all;
    } catch (e) {
      if (whyOf(e) === "unauthorized") await run((tx) => setPmStatus(tx, provider, "error")).catch(() => undefined);
    } finally {
      conn.secret = {};
    }
  }
  return [];
}

/** One account among `logins` (filtered by `want` when given): its user name, "ambiguous" (several), or null (none). */
function oneAccount(logins: readonly PmLogin[], want: string | null): PmLogin | "ambiguous" | null {
  const pick = want ? logins.filter((x) => same(x.username, want)) : logins;
  const users = new Set(pick.map((x) => (x.username ? userKey(x.username) : "")));
  if (users.size > 1) return "ambiguous";
  return pick[0] ?? null; // same account twice (a stale copy): the best match first
}

/**
 * D-cc1 + #12: what one run decided for one site's login, kept across the tsx and Next module copies (globalThis,
 * like `lives`): the source of the user name code typed (`src`, `user` = its hash) and the hashes of every value code
 * typed on a page with a password box (`typed`: a login id typed under another name, `session.pan`, `session.email`).
 * Hashes only: never a user name or a password.
 */
// shortcut: in process memory (bounded, oldest dropped): after a restart the password gate knows no earlier choice and asks for the password unless the vault wins and has it — upgrade: the same hashes on the run's loop state
type LoginRec = { src?: "vault" | "pm"; user?: string; typed: string[] };
const G = globalThis as { finorchPmLogins?: Map<string, LoginRec> };
const RECS = (G.finorchPmLogins ??= new Map<string, LoginRec>());
const RECS_MAX = 5000;
const recKey = (runId: string, host: string) => `${runId}|${host.toLowerCase()}`;
function recOf(runId: string, host: string): LoginRec {
  const k = recKey(runId, host);
  let r = RECS.get(k);
  if (!r) {
    if (RECS.size >= RECS_MAX) RECS.delete(RECS.keys().next().value!);
    r = { typed: [] };
    RECS.set(k, r);
  }
  return r;
}

/** Code typed `value` on this site's login page (a page with a password box), under any name. Hash only. */
export function noteLoginTyped(runId: string, host: string, value: string): void {
  if (!value.trim()) return;
  const r = recOf(runId, host);
  const h = userKey(value);
  if (!r.typed.includes(h)) r.typed = [...r.typed, h].slice(-10);
}

/**
 * What the vault holds for this login, by NAME only (nothing decrypted to decide): the site's password, and the
 * `session.username` value with its scope (`run`: given for this run or order; `other`: the profile's, one name for
 * every site). `readUser` / `readPassword` decrypt only when that value is the one typed.
 */
export interface LoginCtx {
  runId: string;
  host: string;
  pageUrl: string;
  hasPassword: boolean;
  userScope: "run" | "other" | null;
  readUser: () => Promise<string | null>;
  readPassword: () => Promise<string | null>;
}

/**
 * D-cc1 + #12: the user name the AI named (`session.username`) for a site login, from ONE source:
 * - the vault wins (default) and holds this login (a user name and the site's password): the vault's user name;
 * - else the manager: its one account for the site (filtered by a user name given for THIS run, never the profile's
 *   one-for-every-site name); several accounts = null (the user is asked which, never the first);
 * - else the vault's user name. The choice is remembered (hash) so the password follows the same source and account.
 */
export async function loginUsername(run: PmRunner, userId: string, c: LoginCtx, d: Deps = {}): Promise<string | null> {
  const pref: LoginSource = await run((tx) => getLoginSource(tx, userId)).catch(() => "vault" as const);
  const rec = recOf(c.runId, c.host);
  const fromVault = async () => {
    const v = await c.readUser();
    if (v) { rec.src = "vault"; rec.user = userKey(v); }
    return v;
  };
  if (pref === "vault" && c.hasPassword && c.userScope) return fromVault();
  const want = c.userScope === "run" ? await c.readUser() : null;
  const pm = oneAccount(await pmLoginsFor(run, c.pageUrl, d), want);
  if (pm && pm !== "ambiguous" && pm.username && pm.username.length <= 4096) {
    rec.src = "pm";
    rec.user = userKey(pm.username);
    return pm.username;
  }
  if (pm === "ambiguous" && (pref === "password_manager" || !c.userScope)) return null; // which account: the user says
  return fromVault();
}

/**
 * D-cc1 + #12: the password for the login gate, from the SAME source and account as the user name:
 * - the user name came from the vault: the vault's password (as before);
 * - from a manager: that account's password (equal user name); the manager does not answer = null (asked), never a
 *   vault password of another account;
 * - nothing typed through `session.username`: the vault's password when the vault wins and has it; else a manager
 *   account whose user name code typed on this page (`typed`), or the one account when nothing was typed; else the
 *   vault's password when the manager has none.
 */
export async function loginPassword(run: PmRunner, userId: string, c: LoginCtx, d: Deps = {}): Promise<string | null> {
  const rec = recOf(c.runId, c.host);
  if (rec.src === "vault") return c.readPassword();
  if (rec.src === "pm") {
    const hit = (await pmLoginsFor(run, c.pageUrl, d)).find((x) => x.username && userKey(x.username) === rec.user);
    return hit?.password ?? null;
  }
  const pref: LoginSource = await run((tx) => getLoginSource(tx, userId)).catch(() => "vault" as const);
  if (pref === "vault" && c.hasPassword) return c.readPassword();
  const logins = await pmLoginsFor(run, c.pageUrl, d);
  const typed = new Set(rec.typed);
  const mine = typed.size ? logins.filter((x) => x.username && typed.has(userKey(x.username))) : logins;
  const one = oneAccount(mine, null);
  if (one && one !== "ambiguous") return one.password;
  // The manager has no login for the site, or none for the account code typed: the vault's password (as before).
  if (c.hasPassword && (!logins.length || (typed.size > 0 && !mine.length))) return c.readPassword();
  return null;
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
