/**
 * Work sessions for the UI and the engine (FX4.5, F-05, DATA_MODEL §2): create, list, read, rename, delete;
 * files of a session; value names; values found in files; values the user gives on a `missing_data` card.
 * Server only. Every function takes the caller's RLS transaction (`withRequestUser`), so it sees only own rows.
 *
 * PRIVACY (R2, R3): nothing here decrypts or returns a value. Values go in through `putSessionValue` (encrypted);
 * the one decrypt stays `readValueForTyping`. Audit rows carry ids, value names and counts only.
 */
import {
  and, asc, desc, eq, inArray, piiVault, putSessionValue, runs, sessionFiles, sessionValues, skills, sql, subagents,
  workSessions, createWorkSession, getWorkSession, touchWorkSession, uuidv7, bindHash, type SessionValueSource, type Tx,
} from "@orchesh/db";
import {
  FIELD_VALIDATORS, isSessionFileName, isSessionValueName, labelOfName, validatorOfName, type RunMode, type RunStatus,
} from "@orchesh/shared";
import { textHash } from "@orchesh/snapshot";
import { encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { auditAs } from "./audit";
import type { Found } from "./value-extract";

type User = { id: string };
const who = (u: User) => ({ userId: u.id, actor: "user" });

/** A plain-language reason shown to the user; never a value. */
export class SessionActionError extends Error {}

// ── Asked (empty) values ────────────────────────────────────────────────────

/**
 * text_hash of a value the AI asked for that has no value yet. Not an fnv64 hex string, so it never equals a real
 * textHash: "filled" = text_hash differs from this. No decrypt needed to know it.
 */
// shortcut: session_values has no "empty" column, so an asked value is a row with an encrypted "" and this marker
// hash — upgrade: add a nullable vault_token (or a `filled` column) in a migration and drop the marker.
export const ASKED_HASH = "asked";
const isFilled = (h: string) => h !== ASKED_HASH;

/** Default title: "session, 23 nov 10:42" (India time). Structure only, no values. */
export function newSessionTitle(now = new Date()): string {
  const f = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return `session, ${p.day} ${(p.month ?? "").toLowerCase()} ${p.hour}:${p.minute}`;
}

// ── Sessions ────────────────────────────────────────────────────────────────

/** New work session of the caller; title optional (default from date and time). */
export async function createSession(tx: Tx, user: User, s: { title?: string | null; chatId?: string | null } = {}) {
  const title = s.title?.trim() || newSessionTitle();
  const row = await createWorkSession(tx, { userId: user.id, title, chatId: s.chatId ?? null });
  await auditAs(tx, who(user), "session.create", row.id);
  return row;
}

export interface SessionRow { id: string; title: string; files: number; values: number; runs: number; lastUsed: Date; createdAt: Date }

/** The caller's sessions, last used first, with counts. */
export async function listSessions(tx: Tx, limit = 200): Promise<SessionRow[]> {
  const rows = await tx.select({
    id: workSessions.id, title: workSessions.title, createdAt: workSessions.createdAt, updatedAt: workSessions.updatedAt,
    files: sql<number>`(select count(*)::int from ${sessionFiles} where ${sessionFiles.sessionId} = ${workSessions.id})`,
    values: sql<number>`(select count(*)::int from ${sessionValues} where ${sessionValues.sessionId} = ${workSessions.id} and ${sessionValues.textHash} <> ${ASKED_HASH})`,
    runs: sql<number>`(select count(*)::int from ${runs} where ${runs.sessionId} = ${workSessions.id})`,
    lastUsed: sql<Date>`extract(epoch from greatest(${workSessions.updatedAt},
      coalesce((select max(${sessionValues.updatedAt}) from ${sessionValues} where ${sessionValues.sessionId} = ${workSessions.id}), ${workSessions.createdAt}),
      coalesce((select max(${sessionFiles.updatedAt}) from ${sessionFiles} where ${sessionFiles.sessionId} = ${workSessions.id}), ${workSessions.createdAt}),
      coalesce((select max(${runs.updatedAt}) from ${runs} where ${runs.sessionId} = ${workSessions.id}), ${workSessions.createdAt}))) * 1000`
      .mapWith((v) => new Date(Number(v))),
  }).from(workSessions).orderBy(desc(workSessions.updatedAt)).limit(limit);
  return rows.map((r) => ({ id: r.id, title: r.title, files: r.files, values: r.values, runs: r.runs, lastUsed: r.lastUsed, createdAt: r.createdAt }))
    .sort((a, b) => b.lastUsed.getTime() - a.lastUsed.getTime());
}

export interface SessionValueRow {
  name: string;
  label: string;
  source: SessionValueSource;
  /** The file a value was read from (`file.pan_card`), when its source is upload. */
  fromFile: string | null;
  filled: boolean;
  valid: boolean;
  updatedAt: Date;
}

const FROM_FILE = / \(from (file\.[a-z][a-z0-9_]{0,59})\)$/;
/** Label of a value read from a file: "PAN (from file.pan_card)". */
const fromFileLabel = (label: string, file: string) => `${label} (from ${file})`;

/** Value names of a session with label, source, filled and check flags. Never a value. */
export async function sessionValueRows(tx: Tx, sessionId: string): Promise<SessionValueRow[]> {
  const rows = await tx.select({
    name: sessionValues.name, label: sessionValues.label, source: sessionValues.source, valid: sessionValues.valid,
    textHash: sessionValues.textHash, updatedAt: sessionValues.updatedAt,
  }).from(sessionValues).where(eq(sessionValues.sessionId, sessionId)).orderBy(asc(sessionValues.name));
  return rows.map((r) => {
    const m = r.source === "upload" ? FROM_FILE.exec(r.label) : null;
    return {
      name: r.name, label: m ? r.label.slice(0, m.index) : r.label, source: r.source, fromFile: m?.[1] ?? null,
      filled: isFilled(r.textHash), valid: r.valid, updatedAt: r.updatedAt,
    };
  });
}

/**
 * For the engine (explorer prompt, ASK handling): the value names a session has, with label and filled flag.
 * Never a value.
 */
export async function sessionValueNames(tx: Tx, sessionId: string): Promise<{ name: string; label: string; filled: boolean }[]> {
  return (await sessionValueRows(tx, sessionId)).map((r) => ({ name: r.name, label: r.label, filled: r.filled && r.valid }));
}

export interface SessionFileRow { id: string; name: string; fileName: string; size: number; mime: string; createdAt: Date; updatedAt: Date }

/** Files of a session (metadata only; the bytes stay in the BlobStore). For the session page and the /files page. */
export async function filesOfSession(tx: Tx, sessionId: string): Promise<SessionFileRow[]> {
  return tx.select({
    id: sessionFiles.id, name: sessionFiles.name, fileName: sessionFiles.fileName, size: sessionFiles.size, mime: sessionFiles.mime,
    createdAt: sessionFiles.createdAt, updatedAt: sessionFiles.updatedAt,
  }).from(sessionFiles).where(eq(sessionFiles.sessionId, sessionId)).orderBy(asc(sessionFiles.createdAt));
}

export interface SessionRunRow { id: string; status: RunStatus; mode: RunMode; soldier: string | null; goal: string | null; createdAt: Date }

/** Runs of a session, newest first. */
export async function runsOfSession(tx: Tx, sessionId: string): Promise<SessionRunRow[]> {
  return tx.select({
    id: runs.id, status: runs.status, mode: runs.mode, soldier: subagents.name, goal: runs.goal, createdAt: runs.createdAt,
  }).from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(runs.sessionId, sessionId)).orderBy(desc(runs.createdAt));
}

/** Everything the session page shows. Throws SessionError not_found (RLS: another user's session is not found). */
export async function readSession(tx: Tx, sessionId: string) {
  const session = await getWorkSession(tx, sessionId);
  const [values, files, runList] = [await sessionValueRows(tx, sessionId), await filesOfSession(tx, sessionId), await runsOfSession(tx, sessionId)];
  return { session, values, files, runs: runList };
}

export async function renameSession(tx: Tx, user: User, s: { sessionId: string; title: string }) {
  const title = s.title.trim().slice(0, 200);
  if (!title) throw new SessionActionError("Give the session a name.");
  await getWorkSession(tx, s.sessionId);
  await tx.update(workSessions).set({ title }).where(eq(workSessions.id, s.sessionId));
  await touchWorkSession(tx, s.sessionId);
  await auditAs(tx, who(user), "session.rename", s.sessionId);
}

/** Deletes value rows and their vault rows (children first: session_values points at pii_vault). */
async function deleteValues(tx: Tx, sessionId: string, names?: string[]) {
  if (names && names.length === 0) return 0;
  const where = names ? and(eq(sessionValues.sessionId, sessionId), inArray(sessionValues.name, names)) : eq(sessionValues.sessionId, sessionId);
  const gone = await tx.delete(sessionValues).where(where).returning({ token: sessionValues.vaultToken });
  const tokens = gone.map((g) => g.token);
  if (names) { if (tokens.length) await tx.delete(piiVault).where(inArray(piiVault.token, tokens)); }
  else await tx.delete(piiVault).where(eq(piiVault.sessionId, sessionId)); // also any vault row left without a value row
  return gone.length;
}

/**
 * Deletes the session's values (and vault rows) and files. The session row goes too when nothing else points at it;
 * a session with runs is kept, empty, so its runs stay in the runs list (FX9.1 deletes it with its runs later).
 * Returns the blob keys to delete AFTER the commit (a failed blob delete is swept by the retention job).
 */
export async function deleteSession(tx: Tx, user: User, sessionId: string): Promise<{ keys: string[]; kept: boolean }> {
  await getWorkSession(tx, sessionId);
  const [live] = await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.sessionId, sessionId), sql`${runs.status} not in ('done', 'failed', 'stopped')`)).limit(1);
  if (live) throw new SessionActionError("A run of this session is still open. Stop it first, then delete the session.");
  const values = await deleteValues(tx, sessionId);
  const files = await tx.delete(sessionFiles).where(eq(sessionFiles.sessionId, sessionId)).returning({ key: sessionFiles.s3Key });
  let kept = true;
  try {
    // savepoint: a row that still points at the session (a run, a usage row) keeps it, without failing the delete
    await tx.transaction(async (sp) => { await sp.delete(workSessions).where(eq(workSessions.id, sessionId)); });
    kept = false;
  } catch { /* kept, empty */ }
  await auditAs(tx, who(user), kept ? "session.empty" : "session.delete", sessionId, `${values} values, ${files.length} files`);
  return { keys: files.map((f) => f.key), kept };
}

// ── Files ───────────────────────────────────────────────────────────────────

/** Removes one file and the values that were read from it. Returns the blob key to delete after the commit. */
export async function removeSessionFile(tx: Tx, user: User, s: { sessionId: string; fileId: string }): Promise<{ key: string }> {
  await getWorkSession(tx, s.sessionId);
  const [f] = await tx.delete(sessionFiles)
    .where(and(eq(sessionFiles.id, s.fileId), eq(sessionFiles.sessionId, s.sessionId))).returning({ key: sessionFiles.s3Key, name: sessionFiles.name });
  if (!f) throw new SessionActionError("File not found.");
  const read = (await sessionValueRows(tx, s.sessionId)).filter((v) => v.source === "upload" && v.fromFile === f.name).map((v) => v.name);
  const n = await deleteValues(tx, s.sessionId, read);
  await touchWorkSession(tx, s.sessionId);
  await auditAs(tx, who(user), "session.file.remove", s.sessionId, `${f.name} · ${n} values`);
  return { key: f.key };
}

/**
 * Saves values found in a file (value-extract.ts) with source `upload`. Never overwrites a value: a value already
 * in the session (same text hash) is skipped; a name in use gets a numeric suffix (`session.pan_2`); a name the AI
 * asked for and that is still empty is filled. Returns the names saved.
 */
export async function saveExtractedValues(tx: Tx, user: User, s: { sessionId: string; file: string; found: Found[] }): Promise<string[]> {
  if (!s.found.length) return [];
  const rows = await tx.select({ name: sessionValues.name, textHash: sessionValues.textHash }).from(sessionValues)
    .where(eq(sessionValues.sessionId, s.sessionId));
  const byName = new Map(rows.map((r) => [r.name, r.textHash]));
  const saved: string[] = [];
  for (const f of s.found) {
    const h = textHash(f.value);
    const family = [...byName.entries()].filter(([n]) => n === f.base || n.startsWith(`${f.base}_`) && /^\d+$/.test(n.slice(f.base.length + 1)));
    if (family.some(([, hh]) => hh === h)) continue; // already in the session
    let name: string | null = null;
    let label: string | undefined = fromFileLabel(f.label, s.file);
    if (byName.get(f.base) === ASKED_HASH) { name = f.base; label = undefined; } // fill the asked one, keep its label
    else for (let k = 1; k <= 9 && !name; k++) { const n = k === 1 ? f.base : `${f.base}_${k}`; if (!byName.has(n)) name = n; }
    if (!name || !isSessionValueName(name)) continue;
    await putSessionValue(tx, { userId: user.id, sessionId: s.sessionId, name, value: f.value, source: "upload", label });
    byName.set(name, h);
    saved.push(name);
  }
  if (saved.length) await auditAs(tx, { userId: user.id, actor: "system" }, "session.value.extract", s.sessionId, `${s.file} · ${saved.join(" ")}`.slice(0, 500));
  return saved;
}

// ── Values the AI asks for (missing_data) ───────────────────────────────────

/**
 * For the engine: adds an empty named value the AI asked for (ASK op), so the session page and the next
 * missing_data card show it. Does nothing when the name exists. Never takes a value.
 */
export async function addAskedValue(tx: Tx, user: User, s: { sessionId: string; name: string; label?: string }): Promise<{ name: string; created: boolean }> {
  if (!isSessionValueName(s.name)) throw new SessionActionError("A value name must be session.<snake_case>.");
  const ws = await getWorkSession(tx, s.sessionId);
  const [old] = await tx.select({ id: sessionValues.id }).from(sessionValues)
    .where(and(eq(sessionValues.sessionId, s.sessionId), eq(sessionValues.name, s.name))).limit(1);
  if (old) return { name: s.name, created: false };
  const token = uuidv7();
  const sealed = await encrypt(keyProviderFromEnv(), "", token);
  await tx.insert(piiVault).values({ userId: user.id, sessionId: s.sessionId, token, piiType: s.name, ...sealed });
  await tx.insert(sessionValues).values({
    userId: user.id, sessionId: s.sessionId, name: s.name, label: (s.label?.trim() || labelOfName(s.name)).slice(0, 120),
    vaultToken: token, source: "ai_ask", valid: false, textHash: ASKED_HASH,
    bindHash: `${ASKED_HASH}:${bindHash(ws.bindSalt, token)}`, // matches no typed value
  });
  await touchWorkSession(tx, s.sessionId);
  await auditAs(tx, { userId: user.id, actor: "ai" }, "session.value.ask", s.sessionId, s.name);
  return { name: s.name, created: true };
}

const UPPER = new Set(["pan", "gstin", "ifsc", "tan", "cin"]);
const VALUE_MAX = 500;

/** Server check of one value by its name's validator. Free text (no validator) is allowed (CARRY_OVER §3). */
export function checkValue(name: string, raw: string): { value: string } | { error: string } {
  const v = validatorOfName(name);
  let value = raw.trim();
  if (!value) return { error: "Enter a value." };
  if (value.length > VALUE_MAX) return { error: "The value is too long." };
  if (v && UPPER.has(v)) value = value.toUpperCase().replace(/\s+/g, "");
  if (v === "pin" || v === "mobile" || v === "din") value = value.replace(/[\s-]/g, "");
  if (v && !FIELD_VALIDATORS[v].safeParse(value).success) return { error: `This is not a valid ${v === "pin" ? "PIN code" : v === "date" ? "date" : v.toUpperCase()}.` };
  return { value };
}

export interface MissingDataResult {
  /** Keys (value and file names) that now have a value or file in the session. */
  filled: string[];
  /** Keys that were not saved, with a plain reason. */
  errors: { key: string; error: string }[];
}

/**
 * The `missing_data` card's values (FX4.5 e): each value checked again here, saved encrypted to the session with
 * source `you`; file keys are checked against the session's files (the page uploads them first through
 * POST /api/sessions/:id/files). A runId must be a run of this session.
 */
export async function saveMissingData(
  tx: Tx,
  user: User,
  s: { sessionId: string; runId?: string; values: { key: string; value: string }[]; fileKeys: string[] },
): Promise<MissingDataResult> {
  await getWorkSession(tx, s.sessionId);
  if (s.runId) {
    const [r] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, s.runId)).limit(1);
    if (!r || r.sessionId !== s.sessionId) throw new SessionActionError("This run is not part of the session.");
  }
  const filled: string[] = [];
  const errors: MissingDataResult["errors"] = [];
  for (const { key, value } of s.values) {
    if (!isSessionValueName(key)) { errors.push({ key, error: "Unknown value name." }); continue; }
    const c = checkValue(key, value);
    if ("error" in c) { errors.push({ key, error: c.error }); continue; }
    await putSessionValue(tx, { userId: user.id, sessionId: s.sessionId, name: key, value: c.value, source: "you" });
    filled.push(key);
  }
  const keys = s.fileKeys.filter(isSessionFileName);
  for (const k of s.fileKeys) if (!isSessionFileName(k)) errors.push({ key: k, error: "Unknown file name." });
  if (keys.length) {
    const have = new Set((await tx.select({ n: sessionFiles.name }).from(sessionFiles)
      .where(and(eq(sessionFiles.sessionId, s.sessionId), inArray(sessionFiles.name, keys)))).map((r) => r.n));
    for (const k of keys) {
      if (have.has(k)) filled.push(k);
      else errors.push({ key: k, error: "The file was not attached." });
    }
  }
  if (filled.length) {
    await auditAs(tx, who(user), "session.value.save", s.sessionId, `${s.runId ? `run ${s.runId} · ` : ""}${filled.join(" ")}`.slice(0, 500));
  }
  return { filled, errors };
}
