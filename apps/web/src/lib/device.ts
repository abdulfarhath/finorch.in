/**
 * Extension device auth (apps/extension/CONTRACT.md). A device token is opaque random bytes;
 * only its sha256 is stored in extension_sessions.token_hash. The extension sends no cookies,
 * so the token lookup runs on the jobs pool (cross-user, like better-auth, A-29); everything after it
 * runs under RLS as the token's owner.
 */
import { createHash, randomBytes, randomInt } from "node:crypto";
import { eq, extensionSessions, withUser } from "@orchesh/db";
import { appDb, dbFor } from "./db";

export const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

/** 32 random bytes, base64url: 43 printable ASCII chars. */
export const newDeviceToken = () => randomBytes(32).toString("base64url");

// No 0/O/1/I so the code is easy to read and type. Still matches the contract's /^[A-Z0-9]{8}$/.
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newPairCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
export const PAIR_CODE_TTL_MS = 10 * 60_000;

/** Every extension route checks Origin == EXTENSION_ORIGIN. Unset env fails closed. */
export const extensionOriginOk = (req: Request) => {
  const want = process.env.EXTENSION_ORIGIN;
  return !!want && req.headers.get("origin") === want;
};

export const jsonNoStore = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

export type Device = { id: string; userId: string };

/** Device of this request, or the Response to return (403 wrong origin, 401 bad / revoked / expired token). */
export async function requireDevice(req: Request): Promise<Device | Response> {
  if (!extensionOriginOk(req)) return jsonNoStore({ error: "forbidden" }, 403);
  const m = /^Bearer ([\x21-\x7e]{32,512})$/.exec(req.headers.get("authorization") ?? "");
  if (!m?.[1]) return jsonNoStore({ error: "unauthorized" }, 401);
  const [row] = await dbFor("JOBS_DATABASE_URL")
    .select({ id: extensionSessions.id, userId: extensionSessions.userId, status: extensionSessions.status })
    .from(extensionSessions)
    .where(eq(extensionSessions.tokenHash, sha256Hex(m[1])))
    .limit(1);
  if (!row || row.status !== "active") return jsonNoStore({ error: "unauthorized" }, 401);
  // shortcut: no server-side idle expiry of device tokens (the extension drops itself after 30 min idle, A-28) — upgrade: treat last_seen older than SESSION_IDLE_MINUTES as expired here and in isDeviceActive.
  await withUser(appDb(), row.userId, (tx) =>
    tx.update(extensionSessions).set({ lastSeen: new Date() }).where(eq(extensionSessions.id, row.id)),
  );
  return { id: row.id, userId: row.userId };
}

/** Hook for the WS gateway (B4.2): is this extension_sessions row still active? Call it on upgrade and per run token. */
export async function isDeviceActive(sessionId: string): Promise<boolean> {
  const [row] = await dbFor("JOBS_DATABASE_URL")
    .select({ status: extensionSessions.status })
    .from(extensionSessions)
    .where(eq(extensionSessions.id, sessionId))
    .limit(1);
  return row?.status === "active";
}

// Kept on globalThis so dev reloads share one listener set.
const g = globalThis as unknown as { orcheshDeviceRevoked?: Set<(sessionId: string) => void> };
const revokedListeners = (g.orcheshDeviceRevoked ??= new Set());

/** Hook for the WS gateway (B4.2): register to close the device's open sockets with 4003. Returns an unsubscribe. */
export function onDeviceRevoked(fn: (sessionId: string) => void): () => void {
  revokedListeners.add(fn);
  return () => revokedListeners.delete(fn);
}

/** Call after the revoke transaction commits. */
// shortcut: in-process listeners only; a gateway in another process is not told — upgrade: Postgres LISTEN/NOTIFY on revoke.
export function deviceRevoked(sessionId: string) {
  for (const fn of revokedListeners) fn(sessionId);
}
