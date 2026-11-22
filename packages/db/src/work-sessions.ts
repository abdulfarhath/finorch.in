/**
 * Work sessions (FX1.2, DATA_MODEL §2) and their values and files (FX1.3).
 *
 * PRIVACY (R2, R3): a value is plaintext only (a) on its way in, in `putSessionValue`, which encrypts it and takes
 * its two hashes, and (b) in `readValueForTyping`, THE one function that decrypts: one value, for the one act (or
 * prepare-mode clipboard copy) that types it now. Every other reader gets names, labels, sources, checks and hashes.
 * Nothing here logs a value or puts one in an error.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { FIELD_VALIDATORS, isSessionFileName, isSessionValueName, labelOfName, validatorOfName, type ENUMS } from "@orchesh/shared";

export type SessionValueSource = (typeof ENUMS.sessionValueSource)[number];
import { textHash } from "@orchesh/snapshot";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { vaultSetCiphertext, type Tx } from "./client.ts";
import { SESSION_RETENTION_DAYS, piiVault, sessionFiles, sessionValues, users, workSessions } from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";

const VALUE_MAX = 4096;

export class SessionError extends Error {
  constructor(readonly code: "not_found" | "bad_name" | "bad_value", message: string) {
    super(message); // never a value
    this.name = "SessionError";
  }
}

/** Same as `bindHash` in apps/extension/src/page/recorder.ts (CONTRACT.md "Bind hash"). */
export const bindHash = (salt: string, v: string) => textHash(salt + v.toLowerCase().replace(/\s+/g, " ").trim());

async function retentionDays(tx: Tx, userId: string): Promise<number> {
  const [u] = await tx.select({ s: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const d = u?.s.sessionRetentionDays ?? SESSION_RETENTION_DAYS;
  return Number.isInteger(d) && d > 0 ? d : SESSION_RETENTION_DAYS;
}

const deleteAfter = (days: number) => sql`now() + make_interval(days => ${days})`;

/** New work session. Title from the first order (structure only; no values in titles). */
export async function createWorkSession(tx: Tx, s: { userId: string; title: string; chatId?: string | null }) {
  const days = await retentionDays(tx, s.userId);
  const [row] = await tx.insert(workSessions).values({
    userId: s.userId, title: s.title.trim().slice(0, 200) || "Session", chatId: s.chatId ?? null, deleteAfter: deleteAfter(days),
  }).returning();
  return row!;
}

/** The chat's latest work session, or a new one titled `title`. */
export async function chatWorkSession(tx: Tx, s: { userId: string; chatId: string; title: string }) {
  const [row] = await tx.select().from(workSessions).where(eq(workSessions.chatId, s.chatId))
    .orderBy(desc(workSessions.createdAt)).limit(1);
  return row ?? createWorkSession(tx, s);
}

/** A work session of the caller (RLS), or SessionError not_found. */
export async function getWorkSession(tx: Tx, sessionId: string) {
  const [row] = await tx.select().from(workSessions).where(eq(workSessions.id, sessionId)).limit(1);
  if (!row) throw new SessionError("not_found", "Session not found.");
  return row;
}

/** Any change to a session restarts its retention clock (F-17: N days after the last change). */
export async function touchWorkSession(tx: Tx, sessionId: string) {
  const s = await getWorkSession(tx, sessionId);
  const days = await retentionDays(tx, s.userId);
  await tx.update(workSessions).set({ deleteAfter: deleteAfter(days) }).where(eq(workSessions.id, sessionId));
}

/** Names, labels, sources and checks of the session's values. Never a value. */
export async function sessionValueMeta(tx: Tx, sessionId: string | null) {
  const out = new Map<string, { name: string; label: string; source: SessionValueSource; valid: boolean; updatedAt: Date }>();
  if (!sessionId) return out;
  const rows = await tx.select({
    name: sessionValues.name, label: sessionValues.label, source: sessionValues.source, valid: sessionValues.valid, updatedAt: sessionValues.updatedAt,
  }).from(sessionValues).where(eq(sessionValues.sessionId, sessionId)).orderBy(sessionValues.name);
  for (const r of rows) out.set(r.name, r);
  return out;
}

/** Value and file names the AI may use in this session. */
export async function sessionNames(tx: Tx, sessionId: string | null): Promise<{ values: string[]; files: string[] }> {
  if (!sessionId) return { values: [], files: [] };
  const values = await tx.select({ n: sessionValues.name }).from(sessionValues).where(eq(sessionValues.sessionId, sessionId));
  const files = await tx.select({ n: sessionFiles.name }).from(sessionFiles).where(eq(sessionFiles.sessionId, sessionId));
  return { values: values.map((r) => r.n).sort(), files: files.map((r) => r.n).sort() };
}

/**
 * Stores one value: encrypted with a new data key (aad = vault token), hashed for the page-text guard and the
 * teach bind match, checked by the validator its name implies. Replaces an existing value of the same name in place.
 */
export async function putSessionValue(
  tx: Tx,
  v: { userId: string; sessionId: string; name: string; value: string; source: SessionValueSource; label?: string },
) {
  if (!isSessionValueName(v.name)) throw new SessionError("bad_name", "A value name must be session.<snake_case>.");
  const value = v.value.trim();
  if (!value || value.length > VALUE_MAX) throw new SessionError("bad_value", "The value is empty or too long.");
  const s = await getWorkSession(tx, v.sessionId);
  const validator = validatorOfName(v.name);
  const valid = validator ? FIELD_VALIDATORS[validator].safeParse(value).success : true;
  const hashes = { textHash: textHash(value), bindHash: bindHash(s.bindSalt, value) };
  const kp = keyProviderFromEnv();

  const [old] = await tx.select({ token: sessionValues.vaultToken }).from(sessionValues)
    .where(and(eq(sessionValues.sessionId, v.sessionId), eq(sessionValues.name, v.name))).limit(1);
  if (old) {
    const sealed = await encrypt(kp, value, old.token);
    await vaultSetCiphertext(tx, old.token, sealed.ciphertext, sealed.dataKeyId);
    await tx.update(sessionValues).set({ source: v.source, valid, ...hashes, ...(v.label ? { label: v.label } : {}) })
      .where(and(eq(sessionValues.sessionId, v.sessionId), eq(sessionValues.name, v.name)));
  } else {
    const token = uuidv7();
    const sealed = await encrypt(kp, value, token);
    await tx.insert(piiVault).values({ userId: v.userId, sessionId: v.sessionId, token, piiType: v.name, ...sealed });
    await tx.insert(sessionValues).values({
      userId: v.userId, sessionId: v.sessionId, name: v.name, label: v.label ?? labelOfName(v.name),
      vaultToken: token, source: v.source, valid, ...hashes,
    });
  }
  await touchWorkSession(tx, v.sessionId);
  return { name: v.name, valid };
}

/**
 * THE decrypt-at-typing-time function (FX1.3): one session value, decrypted, for the one act (or clipboard copy)
 * that types it now. null when there is none. The caller sends it once and drops it; it is never logged or stored.
 */
export async function readValueForTyping(tx: Tx, sessionId: string | null, name: string): Promise<{ value: string; valid: boolean } | null> {
  if (!sessionId || !isSessionValueName(name)) return null;
  const [r] = await tx.select({
    valid: sessionValues.valid, token: piiVault.token, ciphertext: piiVault.ciphertext, dataKeyId: piiVault.dataKeyId,
  }).from(sessionValues)
    .innerJoin(piiVault, eq(piiVault.token, sessionValues.vaultToken))
    .where(and(eq(sessionValues.sessionId, sessionId), eq(sessionValues.name, name))).limit(1);
  if (!r) return null;
  const value = await decryptField(keyProviderFromEnv(), { ciphertext: r.ciphertext, dataKeyId: r.dataKeyId }, r.token);
  return { value, valid: r.valid };
}

/** textHash of every session value (taken at write time): an echoed value never enters a static text set. */
export async function sessionValueHashes(tx: Tx, sessionId: string | null): Promise<Set<string>> {
  if (!sessionId) return new Set();
  const rows = await tx.select({ h: sessionValues.textHash }).from(sessionValues).where(eq(sessionValues.sessionId, sessionId));
  return new Set(rows.map((r) => r.h));
}

/** `{salt, binds}` for the extension's local bind match while teaching in this session. Hashes only. */
export async function sessionBindHashes(tx: Tx, sessionId: string | null): Promise<{ salt: string; binds: { bind: string; hash: string }[] } | null> {
  if (!sessionId) return null;
  const s = await getWorkSession(tx, sessionId);
  const rows = await tx.select({ bind: sessionValues.name, hash: sessionValues.bindHash }).from(sessionValues)
    .where(eq(sessionValues.sessionId, sessionId));
  return { salt: s.bindSalt, binds: rows };
}

/** Records a file the caller already stored at `s3Key`. Replaces a file of the same name (the old key is returned for deletion). */
export async function putSessionFile(
  tx: Tx,
  f: { userId: string; sessionId: string; name: string; fileName: string; s3Key: string; sha256: string; size: number; mime: string },
): Promise<{ replacedKey: string | null }> {
  if (!isSessionFileName(f.name)) throw new SessionError("bad_name", "A file name must be file.<snake_case>.");
  await getWorkSession(tx, f.sessionId);
  const [old] = await tx.select({ key: sessionFiles.s3Key }).from(sessionFiles)
    .where(and(eq(sessionFiles.sessionId, f.sessionId), eq(sessionFiles.name, f.name))).limit(1);
  const row = { fileName: f.fileName, s3Key: f.s3Key, sha256: f.sha256, size: f.size, mime: f.mime };
  if (old) await tx.update(sessionFiles).set(row).where(and(eq(sessionFiles.sessionId, f.sessionId), eq(sessionFiles.name, f.name)));
  else await tx.insert(sessionFiles).values({ userId: f.userId, sessionId: f.sessionId, name: f.name, ...row });
  await touchWorkSession(tx, f.sessionId);
  return { replacedKey: old && old.key !== f.s3Key ? old.key : null };
}

/** One file of the session by name (metadata + blob key). null when there is none. */
export async function sessionFile(tx: Tx, sessionId: string | null, name: string) {
  if (!sessionId || !isSessionFileName(name)) return null;
  const [r] = await tx.select().from(sessionFiles)
    .where(and(eq(sessionFiles.sessionId, sessionId), eq(sessionFiles.name, name))).limit(1);
  return r ?? null;
}

/** Blob key of a session file. Under `u/<user>/` so account deletion and the retention sweep find it. */
export const sessionFileKey = (userId: string, sessionId: string, fileId: string) => `u/${userId}/s/${sessionId}/${fileId}`;
