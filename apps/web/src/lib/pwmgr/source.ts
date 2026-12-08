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
    await run((tx) => setPmStatus(tx, provider, "error"));
    return { ok: false, why: whyOf(e) };
  } finally {
    conn.secret = {};
  }
}

/** Disconnect: the row and its sealed token are deleted (nothing to tell the manager: the token is the owner's). */
export async function disconnectSource(tx: Tx, provider: unknown): Promise<boolean> {
  return isPmProvider(provider) ? deletePmSource(tx, provider) : false;
}

/**
 * THE lookup for a site login: the first connected manager (PM_ADAPTERS order) with an item for `pageUrl`'s site.
 * A manager that refuses the token is marked `error` and skipped; one that does not answer is skipped. Null = none.
 */
export async function pmLoginFor(run: PmRunner, pageUrl: string, d: Deps = {}): Promise<{ login: PmLogin; provider: PmProvider } | null> {
  const rows = await run((tx) => listPmSources(tx)).catch(() => [] as PmSourceInfo[]);
  for (const provider of PM_PROVIDERS) {
    if (!rows.some((r) => r.provider === provider && r.status === "connected")) continue;
    const conn = await openSource(run, provider).catch(() => null);
    if (!conn) continue;
    try {
      await checkPmServer(PM_ADAPTERS[provider].server(conn.config), d);
      const login = await PM_ADAPTERS[provider].findLogin(conn, pageUrl, callOpts(d));
      if (login && login.password) {
        await run((tx) => touchPmSource(tx, provider)).catch(() => undefined);
        return { login, provider };
      }
    } catch (e) {
      if (whyOf(e) === "unauthorized") await run((tx) => setPmStatus(tx, provider, "error")).catch(() => undefined);
    } finally {
      conn.secret = {};
    }
  }
  return null;
}

/**
 * D-cc1 + #12: the value a login needs (`pick` = the password or the user name), from the source that wins
 * (users.settings.loginSource), else from the other one. `vault` reads the FINORCH vault's value (null = none). The
 * manager is asked only when needed (the vault wins and has it: no call).
 */
export async function loginValue(
  run: PmRunner, userId: string, o: { pageUrl: string; pick: "password" | "username"; vault: () => Promise<string | null> }, d: Deps = {},
): Promise<string | null> {
  const pref: LoginSource = await run((tx) => getLoginSource(tx, userId)).catch(() => "vault" as const);
  const fromPm = async () => {
    const f = await pmLoginFor(run, o.pageUrl, d);
    const v = f ? (o.pick === "password" ? f.login.password : f.login.username) : null;
    return v && v.length <= 4096 ? v : null;
  };
  if (pref === "vault") return (await o.vault()) ?? (await fromPm());
  return (await fromPm()) ?? (await o.vault());
}

/** The one name the AI may type a manager's user name with (R2: it names it, code types it). */
export const PM_USERNAME_NAME = "session.username";
