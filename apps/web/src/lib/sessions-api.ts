/**
 * Session data calls the commander chat makes (FX4.4), behind one small interface so the sessions stream (FX4.5:
 * uploads, Session page, missing_data) can replace the bodies without touching the chat. Values go straight to
 * the session vault (putSessionValue encrypts); the AI never receives them (R2/R3).
 */
import { createHash, randomUUID } from "node:crypto";
import { putSessionFile, putSessionValue, sessionFileKey, SessionError, type Tx } from "@orchesh/db";
import { isSessionValueName } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";

export type SessionsUser = { id: string };

/**
 * Upload route the order box "attach file" posts to (multipart `file` + `sessionId`). null = not built yet: the
 * button is shown disabled with a note.
 */
// shortcut: no session upload route in this stream — upgrade: the sessions stream (FX4.5) sets its route here
export const SESSION_UPLOAD_ROUTE: string | null = null;

/**
 * `missing_data` card → session. Typed values only (source "you"); each `key` must be a `session.x` name.
 * Returns the names saved (never values).
 */
// shortcut: minimal body (typed values, no files) until the sessions stream owns it — upgrade: FX4.5 missing_data save with file uploads + validators per type
export async function submitMissingData(
  tx: Tx,
  user: SessionsUser,
  input: { sessionId: string; values: { key: string; value: string }[]; fileKeys: string[] },
): Promise<{ names: string[] }> {
  if (input.fileKeys.length) throw new SessionError("bad_value", "Files cannot be added here yet. Add them on the session page.");
  const names: string[] = [];
  for (const v of input.values) {
    if (!isSessionValueName(v.key)) throw new SessionError("bad_name", "This card asks for an unknown value name.");
    if (!v.value.trim()) continue;
    await putSessionValue(tx, { userId: user.id, sessionId: input.sessionId, name: v.key, value: v.value.trim(), source: "you" });
    names.push(v.key);
  }
  return { names };
}

/**
 * Stores a text file (an uploaded or pasted guide) with the session: blob under `u/<user>/s/<session>/…`
 * + a `session_files` row named `name` (`file.x`). A replaced blob is deleted after the row moves.
 */
export async function putSessionText(
  tx: Tx,
  user: SessionsUser,
  input: { sessionId: string; name: string; fileName: string; text: string },
): Promise<void> {
  const bytes = Buffer.from(input.text, "utf8");
  const key = sessionFileKey(user.id, input.sessionId, randomUUID());
  const store = blobStoreFromEnv();
  await store.put(key, bytes, "text/plain");
  const { replacedKey } = await putSessionFile(tx, {
    userId: user.id, sessionId: input.sessionId, name: input.name, fileName: input.fileName.slice(0, 200),
    s3Key: key, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mime: "text/plain",
  });
  // shortcut: the old blob is deleted at once, not through the blob_deletes outbox — upgrade: queue it in blob_deletes after commit
  if (replacedKey) await store.delete(replacedKey).catch(() => undefined);
}
