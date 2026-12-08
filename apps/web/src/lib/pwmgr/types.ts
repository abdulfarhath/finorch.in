/**
 * Feature #12 (lane/pwmgr): password-manager login sources next to the FINORCH vault. The shared adapter contract.
 *
 * An adapter turns the owner's sealed credentials (never logged, never sent to a model: R2) into ONE login for a site
 * URL. Code (training.ts, D-cc1) types what it returns exactly as it types the vault's saved password: the AI only
 * ever names `session.username` and the login gate's password name.
 *
 * Adapters are pure: every network call goes through the injected `fetch` (tests pass a fake; no real account is
 * ever called in a test). Errors are `PmError` with a code word only: never a token, a URL query, a response body or
 * an item value.
 */

/** At most this many tied logins are read for one site. */
export const PM_TIES_MAX = 5;

export const PM_PROVIDERS = ["bitwarden", "1password"] as const;
export type PmProvider = (typeof PM_PROVIDERS)[number];

/** Why a call failed. The screen words come from the settings page; no secret is ever in the message. */
export type PmWhy = "bad_input" | "unauthorized" | "unreachable" | "bad_answer" | "not_found";

export class PmError extends Error {
  constructor(readonly why: PmWhy) {
    super(`password manager: ${why}`); // never a token or a value
    this.name = "PmError";
  }
}

/** What the settings form gives `parseConnect`: plain strings from FormData (untrusted). */
export type PmConnectInput = Record<string, string | undefined>;

/**
 * A parsed connect form. `secret` is sealed (vault envelope, aad = row id) and opened only by the store; `config` is
 * stored in plain jsonb and may be shown on screen (a server URL, a vault id): it must NEVER hold a secret.
 */
export interface PmConnect {
  secret: Record<string, string>;
  config: Record<string, string>;
  /** A short label for the settings list (e.g. the server host); never a secret. */
  label: string;
}

/** The opened credentials of one source, for one call. */
export interface PmConn {
  secret: Record<string, string>;
  config: Record<string, string>;
}

/** One login found for a site. PRIVACY: in memory only, until code types it into one frame. */
export interface PmLogin {
  username: string | null;
  password: string;
}

export interface PmCallOpts {
  fetch: typeof fetch;
  /** Milliseconds for each request, headers and body (default 8000). */
  timeoutMs?: number;
  /** Epoch ms after which no request of this lookup starts or goes on (one bound for a whole findLogins). */
  deadline?: number;
}

export interface PmAdapter {
  id: PmProvider;
  /** Screen name ("Bitwarden", "1Password"). */
  name: string;
  /** The connect form's fields (settings UI renders them; `secret: true` = a masked input). */
  fields: readonly { key: string; label: string; secret: boolean; optional?: boolean; placeholder?: string }[];
  /** The server address in `config` every call goes to (source.ts checks it is public before each call: no SSRF). */
  server(config: Record<string, string>): string | undefined;
  /** Validates the form (trust boundary). Throws PmError("bad_input"). */
  parseConnect(input: PmConnectInput): PmConnect;
  /** One cheap authenticated call. Resolves on success (an optional label update); throws PmError. */
  test(conn: PmConn, o: PmCallOpts): Promise<{ label?: string }>;
  /**
   * The logins whose saved URL best matches `pageUrl`'s site (match.ts topMatches: same host beats a parent domain),
   * ALL of the top score, in the manager's order, at most PM_TIES_MAX, each with a non-empty password. Several = the
   * owner keeps more than one account for the site (a CA firm's clients): source.ts never picks one blindly. None: [].
   * Throws PmError on a failed call.
   */
  findLogins(conn: PmConn, pageUrl: string, o: PmCallOpts): Promise<PmLogin[]>;
}

/** The label the AI sees next to `session.username` when a manager is connected (a name, never a value). */
export const PM_USERNAME_LABEL = "User name for this site's login (code fills it from the password manager)";
