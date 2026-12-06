/**
 * C1 (D-conn1): the OAuth 2.0 authorization-code flow (RFC 6749 §4.1) with PKCE S256 (RFC 7636). Pure except for the
 * token call (fetch is passed in), so tests run it against a local fake server. The routes
 * app/api/connect/[provider]/{start,callback} are thin wrappers.
 *
 * - `state` = base64url(JSON {p: provider, u: user id, n: nonce, x: expiry}) + "." + HMAC-SHA256 with the app secret.
 * - The cookie (httpOnly, SameSite=Lax, path /api/connect/<id>, 10 minutes) holds "<nonce>.<PKCE verifier>". The
 *   callback needs both: a state from another browser, user or provider, or a replayed old one, is refused.
 * - Client id and secret come from the env vars the provider names; tokens are returned to the caller for sealing and
 *   never logged. Error texts never hold a token, code or secret.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { tokenSetOf, zTokenAnswer, type OAuthProvider, type TokenSet } from "@orchesh/shared";

export const STATE_TTL_S = 600;
type Env = Record<string, string | undefined>;

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (secret: string, data: string) => createHmac("sha256", secret).update(`finorch-oauth-state|${data}`).digest("base64url");

export const cookieName = (providerId: string) => `fin_oauth_${providerId.replace(/[^a-z0-9-]/g, "_")}`;
export const cookiePath = (providerId: string) => `/api/connect/${providerId}`;
export const redirectUri = (appUrl: string, providerId: string) => `${appUrl.replace(/\/+$/, "")}/api/connect/${providerId}/callback`;
export const pkceChallenge = (verifier: string) => b64u(createHash("sha256").update(verifier).digest());

export type StartOut =
  | { ok: true; location: string; cookie: { name: string; value: string; maxAge: number; path: string; secure: boolean } }
  | { ok: false; why: "not_set_up" };

/** The redirect to the provider's consent page, and the cookie to set with it. */
export function startAuth(p: OAuthProvider, o: { userId: string; appUrl: string; secret: string; env: Env; now?: number }): StartOut {
  const clientId = o.env[p.clientIdEnv];
  if (!clientId || !o.env[p.clientSecretEnv] || !o.secret) return { ok: false, why: "not_set_up" };
  const now = Math.floor((o.now ?? Date.now()) / 1000);
  const nonce = b64u(randomBytes(16));
  const verifier = b64u(randomBytes(32));
  const payload = b64u(JSON.stringify({ p: p.id, u: o.userId, n: nonce, x: now + STATE_TTL_S }));
  const state = `${payload}.${mac(o.secret, payload)}`;
  const url = new URL(p.authorizeUrl);
  const q = url.searchParams;
  q.set("response_type", "code");
  q.set("client_id", clientId);
  q.set("redirect_uri", redirectUri(o.appUrl, p.id));
  if (p.scopes.length) q.set("scope", p.scopes.join(p.scopeSeparator ?? " "));
  q.set("state", state);
  if (p.pkce) {
    q.set("code_challenge", pkceChallenge(verifier));
    q.set("code_challenge_method", "S256");
  }
  for (const [k, v] of Object.entries(p.extraAuthorizeParams ?? {})) q.set(k, v);
  return {
    ok: true,
    location: url.toString(),
    cookie: { name: cookieName(p.id), value: `${nonce}.${verifier}`, maxAge: STATE_TTL_S, path: cookiePath(p.id), secure: o.appUrl.startsWith("https:") },
  };
}

export type FinishOut =
  | { ok: true; tokens: TokenSet; scopes: string[]; accountLabel: string | null }
  | { ok: false; why: "denied" | "bad_state" | "exchange_failed" | "not_set_up" };

/** Checks state + cookie, then trades the code for tokens at the provider's token URL. */
export async function finishAuth(p: OAuthProvider, o: {
  userId: string; appUrl: string; secret: string; env: Env; query: URLSearchParams; cookie: string | undefined;
  fetch?: typeof fetch; now?: number;
}): Promise<FinishOut> {
  const clientId = o.env[p.clientIdEnv];
  const clientSecret = o.env[p.clientSecretEnv];
  if (!clientId || !clientSecret || !o.secret) return { ok: false, why: "not_set_up" };
  if (!checkState(p.id, o)) return { ok: false, why: "bad_state" };
  if (o.query.get("error")) return { ok: false, why: "denied" };
  const code = o.query.get("code");
  if (!code || code.length > 4096) return { ok: false, why: "bad_state" };
  const verifier = (o.cookie ?? "").split(".")[1] ?? "";
  const body = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri(o.appUrl, p.id), client_id: clientId, client_secret: clientSecret });
  if (p.pkce) body.set("code_verifier", verifier);
  const json = await tokenCall(p, body, o.fetch ?? fetch);
  if (!json) return { ok: false, why: "exchange_failed" };
  const a = zTokenAnswer.safeParse(json);
  if (!a.success) return { ok: false, why: "exchange_failed" };
  let label: string | null = null;
  try { label = p.accountLabel?.(json) ?? null; } catch { label = null; }
  return {
    ok: true,
    tokens: tokenSetOf(a.data, o.now ?? Date.now()),
    scopes: a.data.scope ? a.data.scope.split(/[\s,]+/).filter(Boolean) : [...p.scopes],
    accountLabel: label,
  };
}

function checkState(providerId: string, o: { userId: string; secret: string; query: URLSearchParams; cookie: string | undefined; now?: number }): boolean {
  const state = o.query.get("state") ?? "";
  const [payload, sig] = state.split(".");
  if (!payload || !sig || !o.cookie) return false;
  const want = Buffer.from(mac(o.secret, payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
  let s: { p?: unknown; u?: unknown; n?: unknown; x?: unknown };
  try { s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as typeof s; } catch { return false; }
  const nonce = o.cookie.split(".")[0];
  return s.p === providerId && s.u === o.userId && typeof s.n === "string" && s.n === nonce
    && typeof s.x === "number" && s.x >= Math.floor((o.now ?? Date.now()) / 1000);
}

/**
 * POST to the token URL (form body, JSON answer). D-rev13: says why it failed: `invalidGrant` only for a 400/401
 * `invalid_grant` answer (the grant is dead: connect again); a timeout, a 5xx or a network error is not that.
 */
export async function tokenRequest(p: OAuthProvider, body: URLSearchParams, f: typeof fetch): Promise<{ ok: true; json: unknown } | { ok: false; invalidGrant: boolean }> {
  try {
    const r = await f(p.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: body.toString(),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await r.json().catch(() => null)) as unknown;
    const error = json && typeof json === "object" ? (json as { error?: unknown }).error : undefined;
    // D-172: an answer with an `error` is a failure even at HTTP 200 (Zoho); its code may say the grant is dead.
    if (r.ok && error === undefined) return { ok: true, json };
    const dead = typeof error === "string" && !!p.deadGrantErrors?.includes(error);
    return { ok: false, invalidGrant: dead || ((r.status === 400 || r.status === 401) && error === "invalid_grant") };
  } catch {
    return { ok: false, invalidGrant: false };
  }
}

/** The token URL's answer, or null on any failure: the caller says "did not connect". */
export async function tokenCall(p: OAuthProvider, body: URLSearchParams, f: typeof fetch): Promise<unknown> {
  const r = await tokenRequest(p, body, f);
  return r.ok ? r.json : null;
}

/** Best effort: tells the provider to end the token (RFC 7009). Never throws. */
export async function revokeToken(p: OAuthProvider, token: string, env: Env, f: typeof fetch = fetch): Promise<boolean> {
  if (!p.revokeUrl) return false;
  // D-172: Zoho takes only the token, as a query parameter; RFC 7009 apps take the form body with the client.
  const query = p.revokeIn === "query";
  const url = query ? `${p.revokeUrl}${p.revokeUrl.includes("?") ? "&" : "?"}${new URLSearchParams({ token })}` : p.revokeUrl;
  const body = query ? "" : new URLSearchParams({ token, client_id: env[p.clientIdEnv] ?? "", client_secret: env[p.clientSecretEnv] ?? "" }).toString();
  try {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body, redirect: "error", signal: AbortSignal.timeout(10_000) });
    return r.ok;
  } catch {
    return false;
  }
}
