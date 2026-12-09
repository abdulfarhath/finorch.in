/**
 * Work sessions (FX1.2, DATA_MODEL §2) and their values and files (FX1.3).
 *
 * PRIVACY (R2, R3): a value is plaintext only (a) on its way in, in `putSessionValue`, which encrypts it and takes
 * its two hashes, and (b) in `readValueForTyping`, THE one function that decrypts: one value, for the one act (or
 * prepare-mode clipboard copy) that types it now. Every other reader gets names, labels, sources, checks and hashes.
 * Nothing here logs a value or puts one in an error.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { FIELD_VALIDATORS, isSecretName, isSessionFileName, isSessionValueName, labelOfName, validatorOfName, type ENUMS } from "@orchesh/shared";

export type SessionValueSource = (typeof ENUMS.sessionValueSource)[number];
import { textHash } from "@orchesh/snapshot";
import { decryptField, encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { vaultSetCiphertext, type Tx } from "./client.ts";
import { audit } from "./audit.ts";
import { keysInStoredFiles, softDeleteRunFiles } from "./stored-files.ts";
import {
  SESSION_RETENTION_DAYS, aiUsage, chatTaskState, chatValues, evidence, gateEvents, messages, piiVault, profileValues, runFeedback, runSteps, runs, sessionFiles, sessionValues,
  teachSessions, users, workSessions, workflowRuns,
} from "./schema.ts";
import { uuidv7 } from "./uuidv7.ts";

const VALUE_MAX = 4096;

export class SessionError extends Error {
  constructor(readonly code: "not_found" | "bad_name" | "bad_value" | "live_run", message: string) {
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
export async function createWorkSession(tx: Tx, s: { userId: string; title: string; chatId?: string | null; kind?: "work" | "workflow" }) {
  const days = await retentionDays(tx, s.userId);
  const [row] = await tx.insert(workSessions).values({
    userId: s.userId, title: s.title.trim().slice(0, 200) || "Session", chatId: s.chatId ?? null, deleteAfter: deleteAfter(days),
    ...(s.kind ? { kind: s.kind } : {}),
  }).returning();
  return row!;
}

/**
 * loop 11.2 (SIMPLIFY_BRIEF 3.3): the user's one hidden work session, made on first use. Every order, run, upload and
 * value of the user goes here. It is the user's newest work session (nothing else makes one any more), so a user
 * from before keeps the values of their last session; one removed by retention is made again on the next use.
 */
export async function defaultWorkSession(tx: Tx, s: { userId: string; chatId?: string | null }) {
  // CORE2-1: the profile work session (profile values' vault rows) is never the default one. CORE2-1b: found by its
  // kind; a session the user's order titled "profile" is an ordinary session.
  const [row] = await tx.select().from(workSessions).where(and(eq(workSessions.userId, s.userId), ne(workSessions.kind, "profile"), ne(workSessions.kind, "workflow")))
    .orderBy(desc(workSessions.createdAt)).limit(1);
  return row ?? createWorkSession(tx, { userId: s.userId, title: "default", chatId: s.chatId ?? null });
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
  // CORE2-1: migration 0021 moved a profile value WITH its vault row; this session row may still point at it. Such a
  // token is never sealed again here (the user's profile value would change): the session row gets a new token.
  const shared = old ? (await tx.select({ id: profileValues.id }).from(profileValues).where(eq(profileValues.vaultToken, old.token)).limit(1)).length > 0 : false;
  if (old && shared) {
    const token = uuidv7();
    const sealed = await encrypt(kp, value, token);
    await tx.insert(piiVault).values({ userId: v.userId, sessionId: v.sessionId, token, piiType: v.name, ...sealed });
    await tx.update(sessionValues).set({ vaultToken: token, source: v.source, valid, ...hashes, ...(v.label ? { label: v.label } : {}) })
      .where(and(eq(sessionValues.sessionId, v.sessionId), eq(sessionValues.name, v.name)));
  } else if (old) {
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
  return { salt: s.bindSalt, binds: rows.filter((r) => !isSecretName(r.bind)) }; // M12 J4: no password hash leaves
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

interface SessionCascadeResult {
  /** Blob keys (session files, evidence) to delete AFTER the commit; the retention job's outbox / orphan sweep covers a failure. */
  keys: string[];
  counts: { values: number; files: number; runs: number; evidence: number; messages: number };
}

/**
 * THE full delete of a work session (FX9.1, F-17), used by the retention job and the session page's delete action.
 * Runs in the caller's transaction (RLS context of the user, or the jobs role). A session that is already gone throws
 * SessionError not_found (a caller may treat that as done); a LIVE run blocks it (SessionError live_run).
 * Order (children first, so no foreign key is hit): chat messages whose card names a run of the session, evidence,
 * gate events, run steps, `ai_usage` (session and run links set to null: the token rows stay for the monthly limit),
 * the chat task link (`chat_task_state.run_id` set to null), runs, teach sessions (session link set to null), session values, vault rows, files, the session, one audit row
 * (id and counts only).
 */
export async function deleteSessionCascade(tx: Tx, user: { id: string }, sessionId: string): Promise<SessionCascadeResult> {
  await getWorkSession(tx, sessionId);
  const [live] = await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.sessionId, sessionId), sql`${runs.status} not in ('done', 'failed', 'stopped')`)).limit(1);
  if (live) throw new SessionError("live_run", "A run of this session is still open. Stop it first, then delete the session.");
  // A workflow run that has not ended also holds the session (its runs and values). Ended ones go with it (0038 cascade).
  const [liveWf] = await tx.select({ id: workflowRuns.id }).from(workflowRuns)
    .where(and(eq(workflowRuns.sessionId, sessionId), sql`${workflowRuns.status} not in ('done', 'failed', 'stopped')`)).limit(1);
  if (liveWf) throw new SessionError("live_run", "A workflow of this session is still running. Stop it first, then delete the session.");

  const runIds = (await tx.select({ id: runs.id }).from(runs).where(eq(runs.sessionId, sessionId))).map((r) => r.id);
  const keys: string[] = [];
  let nMessages = 0;
  let nEvidence = 0;
  // M2 (D-dl-fix2-2, replaces D-dl-a-2): the session's kept files are soft deleted with it (purged after the 30-day window).
  const nFiles = await softDeleteRunFiles(tx, runIds);
  if (runIds.length) {
    // Cards name their run by id; messages carry no session link of their own.
    for (const id of runIds) {
      nMessages += (await tx.delete(messages).where(sql`${messages.card}::text like ${"%" + id + "%"}`).returning({ id: messages.id })).length;
    }
    const ev = await tx.delete(evidence).where(inArray(evidence.runId, runIds)).returning({ key: evidence.s3Key });
    nEvidence = ev.length;
    // Feature #8 (D-dl-a-2): a stored file keeps its blob when the run's evidence goes (the file is the owner's, per client).
    const kept = await keysInStoredFiles(tx, ev.map((e) => e.key));
    keys.push(...ev.map((e) => e.key).filter((k) => !kept.has(k)));
    await tx.delete(gateEvents).where(inArray(gateEvents.runId, runIds));
    await tx.delete(runSteps).where(inArray(runSteps.runId, runIds));
    await tx.delete(runFeedback).where(inArray(runFeedback.runId, runIds));
    await tx.update(aiUsage).set({ runId: null }).where(inArray(aiUsage.runId, runIds));
    // The chat's task keeps its goal and site; its run link goes (0013 sets it to null too, this is belt and braces).
    await tx.update(chatTaskState).set({ runId: null }).where(inArray(chatTaskState.runId, runIds));
    await tx.update(chatTaskState).set({ parkedRunId: null }).where(inArray(chatTaskState.parkedRunId, runIds)); // M12 J7
  }
  await tx.update(aiUsage).set({ sessionId: null }).where(eq(aiUsage.sessionId, sessionId));
  if (runIds.length) await tx.delete(runs).where(inArray(runs.id, runIds));
  await tx.update(teachSessions).set({ sessionId: null }).where(eq(teachSessions.sessionId, sessionId));
  const values = await tx.delete(sessionValues).where(eq(sessionValues.sessionId, sessionId)).returning({ id: sessionValues.id });
  await tx.delete(chatValues).where(eq(chatValues.sessionId, sessionId)); // CORE2-1b: values waiting in a chat, sealed in this session
  await tx.delete(piiVault).where(eq(piiVault.sessionId, sessionId));
  const files = await tx.delete(sessionFiles).where(eq(sessionFiles.sessionId, sessionId)).returning({ key: sessionFiles.s3Key });
  keys.push(...files.map((f) => f.key));
  await tx.delete(workSessions).where(eq(workSessions.id, sessionId));
  const counts = { values: values.length, files: files.length, runs: runIds.length, evidence: nEvidence, messages: nMessages };
  await audit(tx, {
    userId: user.id, actor: "user", action: "session.delete", target: sessionId,
    detail: `${counts.values} values, ${counts.files + nFiles} files, ${counts.runs} runs, ${counts.evidence} evidence, ${counts.messages} messages`,
  });
  return { keys, counts };
}
