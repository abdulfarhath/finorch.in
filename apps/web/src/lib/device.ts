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

/**
 * Every extension route checks the caller is our extension. Unset env fails closed.
 * Chrome sends `Origin: chrome-extension://<id>` on POST, but NOT on GET/HEAD from an extension that holds the
 * host permission (first seen in the first real-browser run: every GET got 403). So a GET/HEAD with no Origin
 * passes only when `Sec-Fetch-Site` is `none` or absent: a web page cannot produce that (its requests are
 * same-origin / same-site / cross-site, and a page cannot set either header). The device token is the real key.
 */
export const extensionOriginOk = (req: Request) => {
  const want = process.env.EXTENSION_ORIGIN;
  if (!want) return false;
  const origin = req.headers.get("origin");
  if (origin !== null) return origin === want;
  const site = req.headers.get("sec-fetch-site");
  const ok = (req.method === "GET" || req.method === "HEAD") && (site === null || site === "none");
  if (!ok) console.warn(`extension request refused: ${req.method} with no Origin, sec-fetch-site=${site}`);
  return ok;
};

export const jsonNoStore = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

/** Extension version as sent at pairing and, by newer builds, in `x-ext-version` on every device call. */
export const EXT_VERSION_RE = /^[\x20-\x7e]{1,40}$/;

// Chrome manifest versions: 1 to 4 dot-separated integers. Missing parts count as 0.
const versionParts = (v: string) => (/^\d{1,9}(\.\d{1,9}){0,3}$/.test(v) ? v.split(".").map(Number) : null);

/**
 * docs/11 §2: the server rejects old extension versions. MIN_EXTENSION_VERSION empty or unset = no check.
 * A version that is not dotted integers counts as too old; a bad MIN_EXTENSION_VERSION throws (config error).
 */
// shortcut: the WebSocket upgrade and logout are not version-aware, and the side panel shows no "update" state on a 426 after pairing — upgrade: check in isDeviceActive, let logout through, session flag in the extension
export function extensionTooOld(extVersion: string): boolean {
  const min = process.env.MIN_EXTENSION_VERSION?.trim();
  if (!min) return false;
  const want = versionParts(min);
  if (!want) throw new Error("MIN_EXTENSION_VERSION must be 1 to 4 dot-separated integers (see .env.example)");
  const have = versionParts(extVersion.trim());
  if (!have) return true;
  for (let i = 0; i < 4; i++) {
    const d = (have[i] ?? 0) - (want[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  return false;
}

/** 426 Upgrade Required: distinct from 401, so the extension keeps its token and tells the user to update. */
export const extensionTooOldResponse = () =>
  jsonNoStore({ error: "extension_too_old", minVersion: process.env.MIN_EXTENSION_VERSION?.trim() }, 426);

/** `runId`: D-cloudrun1 (G6): the live browser's device is bound to ONE run; null = the user's own extension (any of their runs). */
export type Device = { id: string; userId: string; runId: string | null };

/**
 * Device of this request, or the Response to return (403 wrong origin, 401 bad / revoked / expired token,
 * 426 extension older than MIN_EXTENSION_VERSION). The version checked is the `x-ext-version` header when the
 * extension sends one, else the version stored at pairing.
 */
export async function requireDevice(req: Request): Promise<Device | Response> {
  if (!extensionOriginOk(req)) return jsonNoStore({ error: "forbidden" }, 403);
  const m = /^Bearer ([\x21-\x7e]{32,512})$/.exec(req.headers.get("authorization") ?? "");
  if (!m?.[1]) return jsonNoStore({ error: "unauthorized" }, 401);
  const [row] = await dbFor("JOBS_DATABASE_URL")
    .select({
      id: extensionSessions.id,
      userId: extensionSessions.userId,
      status: extensionSessions.status,
      extVersion: extensionSessions.extVersion,
      runId: extensionSessions.runId,
    })
    .from(extensionSessions)
    .where(eq(extensionSessions.tokenHash, sha256Hex(m[1])))
    .limit(1);
  if (!row || row.status !== "active") return jsonNoStore({ error: "unauthorized" }, 401);
  const sent = req.headers.get("x-ext-version");
  if (extensionTooOld(sent && EXT_VERSION_RE.test(sent) ? sent : row.extVersion)) return extensionTooOldResponse();
  // shortcut: no server-side idle expiry of device tokens (the extension drops itself after 30 min idle, A-28) — upgrade: treat last_seen older than SESSION_IDLE_MINUTES as expired here and in isDeviceActive.
  await withUser(appDb(), row.userId, (tx) =>
    tx.update(extensionSessions).set({ lastSeen: new Date() }).where(eq(extensionSessions.id, row.id)),
  );
  return { id: row.id, userId: row.userId, runId: row.runId ?? null };
}

/** D-cloudrun1 (G6): one device per run. A run-bound device (the live browser's) may drive its own run only; the user's own extension any of theirs. */
export const deviceMayDrive = (d: Pick<Device, "runId">, runId: string): boolean => d.runId === null || d.runId === runId;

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
