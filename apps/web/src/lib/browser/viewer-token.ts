/**
 * D-srv: the short-lived viewer token for the server browser's WebSocket. HMAC-SHA256 over `v1.<userId>.<runId>.<expiry>`
 * with the shared host secret (domain-separated), so it proves "this user may watch this run for the next 60 seconds".
 * The stream route ALSO checks the session cookie's user equals the token's user: a token handed to someone else is useless.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const VIEWER_TOKEN_TTL_MS = 60_000;

const mac = (secret: string, body: string) => createHmac("sha256", `finorch-viewer|${secret}`).update(body).digest("base64url");

export function signViewerToken(o: { userId: string; runId: string; secret: string; now?: number; ttlMs?: number }): string {
  const exp = (o.now ?? Date.now()) + (o.ttlMs ?? VIEWER_TOKEN_TTL_MS);
  const body = `v1.${o.userId}.${o.runId}.${exp}`;
  return `${Buffer.from(body).toString("base64url")}.${mac(o.secret, body)}`;
}

export type ViewerCheck = { ok: true; userId: string; runId: string } | { ok: false; reason: "malformed" | "bad_signature" | "expired" | "other_user" | "other_run" };

/** `userId` is the signed-in user of the request (never read from the token): another user is refused. */
export function verifyViewerToken(token: string, o: { userId: string; runId?: string; secret: string; now?: number }): ViewerCheck {
  const [b64, sig, extra] = token.split(".");
  if (!b64 || !sig || extra !== undefined || token.length > 600 || o.secret.length < 16) return { ok: false, reason: "malformed" };
  const body = Buffer.from(b64, "base64url").toString("utf8");
  const want = Buffer.from(mac(o.secret, body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, reason: "bad_signature" };
  const [v, userId, runId, exp] = body.split(".");
  if (v !== "v1" || !userId || !runId || !exp) return { ok: false, reason: "malformed" };
  if (Number(exp) < (o.now ?? Date.now())) return { ok: false, reason: "expired" };
  if (userId !== o.userId) return { ok: false, reason: "other_user" };
  if (o.runId !== undefined && runId !== o.runId) return { ok: false, reason: "other_run" };
  return { ok: true, userId, runId };
}
