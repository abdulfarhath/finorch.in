/**
 * Session data calls the commander chat makes (FX4.4), wired to the sessions stream (FX4.5, lib/sessions.ts).
 * Values go straight to the session vault (putSessionValue encrypts); the AI never receives them (R2/R3).
 */
import { createHash, randomUUID } from "node:crypto";
import { putSessionFile, sessionFileKey, type Tx } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { saveMissingData, type MissingDataResult } from "./sessions";

type SessionsUser = { id: string };

/**
 * Upload route the order box "attach file" and the `missing_data` file inputs post to
 * (`POST /api/sessions/:id/files`, multipart `name` = `file.x` + `file`). `:id` is replaced with the session id.
 */
export const SESSION_UPLOAD_ROUTE = "/api/sessions/:id/files";

/**
 * `missing_data` card → the run's values (CORE2-1). With no run (CORE2-1b): a profile fact goes to the profile, a task
 * input waits in the chat (`chatId`) for its next run; "save for next time" also keeps the values in the profile.
 * Typed values are checked and saved (source "you", or "ai_ask" for an AI ask); file keys must already be attached
 * through the upload route (the chat uploads them first). Returns the names saved and the ones refused (never values).
 */
export async function submitMissingData(
  tx: Tx,
  user: SessionsUser,
  input: { sessionId: string; runId?: string; chatId?: string; values: { key: string; value: string }[]; fileKeys: string[]; keep?: boolean },
): Promise<MissingDataResult> {
  return saveMissingData(tx, user, input);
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
  await putSessionBytes(tx, user, { sessionId: input.sessionId, name: input.name, fileName: input.fileName, mime: "text/plain", bytes: Buffer.from(input.text, "utf8") });
}

/**
 * D-160: stores checked bytes (the caller checked size and type, `checkFileBytes`) as the session file `name`
 * (`file.x`), in the same BlobStore and `session_files` row as the upload route. Same name again replaces the file.
 */
export async function putSessionBytes(
  tx: Tx,
  user: SessionsUser,
  input: { sessionId: string; name: string; fileName: string; mime: string; bytes: Buffer },
): Promise<void> {
  const bytes = input.bytes;
  const key = sessionFileKey(user.id, input.sessionId, randomUUID());
  const store = blobStoreFromEnv();
  await store.put(key, bytes, input.mime);
  let replacedKey: string | null = null;
  try {
    ({ replacedKey } = await putSessionFile(tx, {
      userId: user.id, sessionId: input.sessionId, name: input.name, fileName: input.fileName.slice(0, 200),
      s3Key: key, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mime: input.mime,
    }));
  } catch (e) {
    await store.delete(key).catch(() => undefined);
    throw e;
  }
  // shortcut: the old blob is deleted at once, not through the blob_deletes outbox — upgrade: queue it in blob_deletes after commit
  if (replacedKey) await store.delete(replacedKey).catch(() => undefined);
}
