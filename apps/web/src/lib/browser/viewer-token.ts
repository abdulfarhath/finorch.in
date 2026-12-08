/**
 * D-srv: the short-lived viewer token for the server browser's WebSocket. HMAC-SHA256 over `v1.<userId>.<runId>.<expiry>`
 * with the shared host secret (domain-separated), so it proves "this user may watch this run for the next 60 seconds".
 * The stream route ALSO checks the session cookie's user equals the token's user: a token handed to someone else is useless.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const VIEWER_TOKEN_TTL_MS = 60_000;

const mac = (secret: string, body: string) => createHmac("sha256", `finorch-viewer|${secret}`).update(body).digest("base64url");

export function signViewerToken(o: { userId: string; runId: string; secret: string; now?: number; ttlMs?: number }): string {
  const exp = (o.now ?? Date.now()) + (o.ttlMs ?? VIEWER_TOKEN_TTL_MS);
  const body = `v2.${o.userId}.${o.runId}.${exp}.${randomBytes(12).toString("base64url")}`; // the last part is the token's own id (single use)
  return `${Buffer.from(body).toString("base64url")}.${mac(o.secret, body)}`;
}

export type ViewerCheck = { ok: true; userId: string; runId: string; jti: string; exp: number } | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "other_user" | "other_run" };

/** `userId` is the signed-in user of the request (never read from the token): another user is refused. */
export function verifyViewerToken(token: string, o: { userId: string; runId?: string; secret: string; now?: number }): ViewerCheck {
  const [b64, sig, extra] = token.split(".");
  if (!b64 || !sig || extra !== undefined || token.length > 600 || o.secret.length < 16) return { ok: false, reason: "malformed" };
  const body = Buffer.from(b64, "base64url").toString("utf8");
  const want = Buffer.from(mac(o.secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: "bad_signature" };
  const [v, userId, runId, exp, jti] = body.split(".");
  if (v !== "v2" || !userId || !runId || !exp || !jti) return { ok: false, reason: "malformed" };
  if (Number(exp) < (o.now ?? Date.now())) return { ok: false, reason: "expired" };
  if (userId !== o.userId) return { ok: false, reason: "other_user" };
  if (o.runId !== undefined && runId !== o.runId) return { ok: false, reason: "other_run" };
  return { ok: true, userId, runId, jti, exp: Number(exp) };
}

// Single use: a token that was used once is refused until it would have expired anyway (then it is dead by its own expiry).
// shortcut: the used-token set is in this process's memory — upgrade: a shared store (Redis / a table) when the app runs more than one process.
const g = globalThis as unknown as { finorchUsedViewerTokens?: Map<string, number> };
const used = (g.finorchUsedViewerTokens ??= new Map());

/** True the first time a token id is claimed, false after. Ids are forgotten once their expiry has passed. */
export function claimViewerToken(jti: string, exp: number, now = Date.now()): boolean {
  for (const [k, e] of used) if (e < now) used.delete(k);
  if (used.has(jti)) return false;
  used.set(jti, exp);
  return true;
}
