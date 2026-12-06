/**
 * D-161: what the Google connectors share ("gmail", "google-drive", "google-calendar", "google-contacts"): one Google OAuth client (env GOOGLE_CLIENT_ID /
 * GOOGLE_CLIENT_SECRET), the OAuth URLs, the account label from the id_token, and small helpers. Own code against the
 * official Google APIs (plain fetch); no third-party code. Not a connector by itself: gmail.ts, google-drive.ts,
 * google-calendar.ts and google-contacts.ts import it (providers/index.ts lists those four).
 *
 * PRIVACY (R2/R3): helpers here never put a value in a summary; tools store values with ctx.putValue / ctx.putFile
 * and return names and counts only.
 */
import { SESSION_VALUE_RE, isSecretName, type OAuthProvider, type ToolCtx } from "@orchesh/shared";
import { readCappedText } from "../capped";

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_CLIENT_ID_ENV = "GOOGLE_CLIENT_ID";
export const GOOGLE_CLIENT_SECRET_ENV = "GOOGLE_CLIENT_SECRET";

const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

/**
 * The account email from the token answer's id_token (OpenID Connect), else null. The id_token comes straight from
 * Google's token URL over TLS, so its claims are read without a signature check (OIDC Core §3.1.3.7, step 6).
 * Shown on /connectors only ("connected as ..."), never to the AI.
 */
export function googleAccountLabel(tokenJson: unknown): string | null {
  const idToken = tokenJson && typeof tokenJson === "object" ? (tokenJson as { id_token?: unknown }).id_token : undefined;
  if (typeof idToken !== "string" || idToken.length > 8192) return null;
  const part = idToken.split(".")[1];
  if (!part) return null;
  try {
    const claims = JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { email?: unknown; email_verified?: unknown };
    if (claims.email_verified === false || typeof claims.email !== "string") return null;
    return EMAIL_RE.test(claims.email) ? claims.email : null;
  } catch {
    return null;
  }
}

/** A Google provider with the shared client, PKCE, offline access (a refresh token) and the consent screen each time. */
export function googleProvider(o: { id: string; name: string; scopes: readonly string[]; apiHosts: readonly string[] }): OAuthProvider {
  return {
    id: o.id,
    name: o.name,
    authorizeUrl: GOOGLE_AUTHORIZE_URL,
    tokenUrl: GOOGLE_TOKEN_URL,
    revokeUrl: GOOGLE_REVOKE_URL,
    scopes: o.scopes,
    clientIdEnv: GOOGLE_CLIENT_ID_ENV,
    clientSecretEnv: GOOGLE_CLIENT_SECRET_ENV,
    pkce: true,
    // offline: Google gives a refresh token; consent: it gives one again on a new connect (else only the first time).
    extraAuthorizeParams: { access_type: "offline", prompt: "consent" },
    accountLabel: googleAccountLabel,
    apiHosts: o.apiHosts,
  };
}

/** The most JSON a Google answer may have (a full mail with inline HTML fits; attachments are not in it). */
export const JSON_MAX_BYTES = 8 * 1024 * 1024;

/**
 * A Google API answer that is not 2xx: the tool fails ("That app did not answer"); the text is never shown. The
 * answer is read with a cap (copied firm-os readCappedBytes): a larger one fails the tool too.
 */
export async function okJson<T>(r: Response, what: string): Promise<T> {
  if (!r.ok) {
    await r.body?.cancel().catch(() => undefined);
    throw new Error(`${what} ${r.status}`);
  }
  return JSON.parse(await readCappedText(r, JSON_MAX_BYTES)) as T;
}

/** "mail_3" / "session.mail_3" -> "session.mail_3"; a name with a prefix and a number 1..99. */
export const refRe = (prefix: string) => new RegExp(`^(?:session\\.)?${prefix}_([1-9][0-9]?)$`);

/** The number in a ref ("session.mail_3" -> 3). The schema already checked the shape. */
export const refNo = (prefix: string, ref: string): number => Number(refRe(prefix).exec(ref)![1]);

/** A session value name the brain gave (not a secret). */
export const isValueName = (n: string) => SESSION_VALUE_RE.test(n) && !isSecretName(n);

/** A Google id (message, draft, file, spreadsheet): letters, digits, "-" and "_" only, so it is safe in a URL path. */
export const GOOGLE_ID_RE = /^[A-Za-z0-9_-]{6,200}$/;

/** The real id behind a ref, or null when there is none or it is not an id shape. */
export async function idOf(getValue: ((name: string) => Promise<string | null>) | undefined, name: string): Promise<string | null> {
  const v = (await getValue?.(name))?.trim() ?? null;
  return v && GOOGLE_ID_RE.test(v) ? v : null;
}

/** "1 mail" / "3 mails". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What a numbered field holds when the new item has none (a list or search again reuses the numbers). */
export const NONE = "(none)";

/**
 * D-161 review: saves `value` as `name`; when it is empty and `name` already holds a value from an earlier list or
 * search, that value is replaced by NONE, so the new item number n never keeps the old item n's field (Sita must not
 * get Ravi's mail address). An empty field that never had a value stays unsaved.
 */
export async function putOrClear(ctx: Pick<ToolCtx, "putValue" | "getValue">, name: string, label: string, value: string): Promise<void> {
  if (value) return ctx.putValue(name, label, value);
  const old = await ctx.getValue?.(`session.${name}`);
  if (old && old !== NONE) await ctx.putValue(name, label, NONE);
}
