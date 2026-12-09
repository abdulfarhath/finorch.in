/**
 * Feature #8 (migration 0030): files a run downloaded (GSTR-2B, a challan, an acknowledgement PDF) or the owner
 * picked, per user (RLS on user_id, R1) and per client (`client_ref`, the owner's own label). Linked to run and step.
 *
 * PRIVACY (R2, R3): the bytes live only in the BlobStore at `s3_key`; these helpers return metadata (name, size,
 * type, sha256, slot) and never the bytes. Only code (the file routes) reads the blob. The AI is told names and slots.
 * Every function takes a `withUser` tx: RLS refuses another user's row (it reads as "not found").
 */
import { and, desc, eq, gte, inArray, isNull, lte, or, sql, type AnyColumn } from "drizzle-orm";
import type { Db, Tx } from "./client.ts";
import { storedFiles, users } from "./schema.ts";

/** Retention default (decided by cloud agent, 8 Dec 2026; DECISIONS_LOG D-dl-3): a stored file is kept 365 days. */
export const STORED_FILE_RETENTION_DAYS = 365;
/** A soft-deleted file's blob and row are removed this many days after the delete (undo window). */
export const STORED_FILE_PURGE_AFTER_DELETE_DAYS = 30;
/** `file.<snake>`: the slot a saved skill names (same shape as a session file name). */
export const STORED_FILE_SLOT_RE = /^file\.[a-z0-9_]{1,60}$/;

export type StoredFileSource = "download" | "upload" | "picked";
export type StoredFileRow = typeof storedFiles.$inferSelect;
/** What callers outside the file routes may see: everything but the blob key. */
export type StoredFileMeta = Omit<StoredFileRow, "s3Key" | "orgId" | "updatedAt">;

const META = {
  id: storedFiles.id, userId: storedFiles.userId, createdAt: storedFiles.createdAt, runId: storedFiles.runId, stepId: storedFiles.stepId,
  clientRef: storedFiles.clientRef, slot: storedFiles.slot, source: storedFiles.source, name: storedFiles.name, size: storedFiles.size,
  mime: storedFiles.mime, type: storedFiles.type, sha256: storedFiles.sha256, evidenceId: storedFiles.evidenceId,
  expiresAt: storedFiles.expiresAt, deletedAt: storedFiles.deletedAt,
};

export interface NewStoredFile {
  userId: string;
  runId: string | null;
  stepId: string | null;
  clientRef?: string | null;
  slot?: string | null;
  source: StoredFileSource;
  name: string;
  size: number;
  mime: string;
  type: string;
  sha256: string;
  s3Key: string;
  evidenceId?: string | null;
  /** Override of the retention end (default: see `storedFileExpiry`). */
  expiresAt?: Date;
}

/**
 * M2 (D-dl-fix2-2): a file is kept 365 days, or the user's own `sessionRetentionDays` (users.settings, F-17) when that is
 * shorter. A bad or missing setting means 365.
 */
export async function storedFileExpiry(tx: Tx, userId: string, now = new Date()): Promise<Date> {
  const [u] = await tx.select({ s: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const d = (u?.s as { sessionRetentionDays?: unknown } | undefined)?.sessionRetentionDays;
  const days = typeof d === "number" && Number.isInteger(d) && d > 0 ? Math.min(d, STORED_FILE_RETENTION_DAYS) : STORED_FILE_RETENTION_DAYS;
  return new Date(now.getTime() + days * 86_400_000);
}

/** One new row; returns its id. A bad slot is dropped (never stored), the DB checks the rest. */
export async function insertStoredFile(tx: Tx, f: NewStoredFile): Promise<string> {
  const slot = f.slot && STORED_FILE_SLOT_RE.test(f.slot) ? f.slot : null;
  const [row] = await tx.insert(storedFiles).values({
    userId: f.userId, runId: f.runId, stepId: f.stepId, clientRef: f.clientRef ?? null, slot, source: f.source,
    name: f.name, size: f.size, mime: f.mime, type: f.type, sha256: f.sha256, s3Key: f.s3Key, evidenceId: f.evidenceId ?? null,
    expiresAt: f.expiresAt ?? (await storedFileExpiry(tx, f.userId)),
  }).returning({ id: storedFiles.id });
  return row!.id;
}

/** Live (not soft-deleted) files, newest first; optionally of one run or one client. Metadata only. */
export async function listStoredFiles(tx: Tx, opts: { runId?: string; clientRef?: string; limit?: number } = {}): Promise<StoredFileMeta[]> {
  return tx.select(META).from(storedFiles).where(and(
    isNull(storedFiles.deletedAt),
    opts.runId ? eq(storedFiles.runId, opts.runId) : undefined,
    opts.clientRef ? eq(storedFiles.clientRef, opts.clientRef) : undefined,
  )).orderBy(desc(storedFiles.createdAt)).limit(Math.min(opts.limit ?? 200, 500));
}

/** One live file WITH its blob key (file routes only). null = none, deleted, or another user's (RLS). */
export async function storedFileForRead(tx: Tx, id: string): Promise<StoredFileRow | null> {
  const [row] = await tx.select().from(storedFiles).where(and(eq(storedFiles.id, id), isNull(storedFiles.deletedAt))).limit(1);
  return row ?? null;
}

/**
 * The newest live file in `slot` (for a replay's UPLOAD step). With a client, that client's file first, then one with
 * no client; never another client's file. WITH the blob key (file routes only).
 */
export async function latestInSlot(tx: Tx, slot: string, clientRef?: string | null): Promise<StoredFileRow | null> {
  if (!STORED_FILE_SLOT_RE.test(slot)) return null;
  const rows = await tx.select().from(storedFiles).where(and(
    eq(storedFiles.slot, slot), isNull(storedFiles.deletedAt),
    clientRef ? or(eq(storedFiles.clientRef, clientRef), isNull(storedFiles.clientRef)) : isNull(storedFiles.clientRef),
  )).orderBy(desc(storedFiles.createdAt)).limit(20);
  return rows.find((r) => clientRef && r.clientRef === clientRef) ?? rows[0] ?? null;
}

/** Soft delete. true = a live row of this user was marked. */
export async function softDeleteStoredFile(tx: Tx, id: string, now = new Date()): Promise<boolean> {
  const r = await tx.update(storedFiles).set({ deletedAt: now }).where(and(eq(storedFiles.id, id), isNull(storedFiles.deletedAt))).returning({ id: storedFiles.id });
  return r.length === 1;
}

/** Set (or clear) the client label of a live file. */
export async function setStoredFileClient(tx: Tx, id: string, clientRef: string | null): Promise<boolean> {
  const c = clientRef?.trim() ? clientRef.trim().slice(0, 80) : null;
  const r = await tx.update(storedFiles).set({ clientRef: c }).where(and(eq(storedFiles.id, id), isNull(storedFiles.deletedAt))).returning({ id: storedFiles.id });
  return r.length === 1;
}

/** Rows the retention job removes now: expired, or soft-deleted longer than the purge window (jobs role, all users). */
export function purgeDue(now = new Date()) {
  const cut = new Date(now.getTime() - STORED_FILE_PURGE_AFTER_DELETE_DAYS * 86_400_000);
  // L-c (D-dl-fix4-2): the user's CURRENT sessionRetentionDays (whole number, 1..364) also counts: a file older than that is due,
  // whatever date it got at insert (the setting may have been shortened since). Same reading as storedFileExpiry.
  const shortened = sql`exists (select 1 from users u where u.id = ${storedFiles.userId}
    and jsonb_typeof(u.settings -> 'sessionRetentionDays') = 'number'
    and case when (u.settings ->> 'sessionRetentionDays') ~ '^[1-9][0-9]{0,2}$'
      then (u.settings ->> 'sessionRetentionDays')::int < ${STORED_FILE_RETENTION_DAYS}
        and ${storedFiles.createdAt} + make_interval(days => (u.settings ->> 'sessionRetentionDays')::int) <= ${now}
      else false end)`;
  return or(lte(storedFiles.expiresAt, now), shortened, and(sql`${storedFiles.deletedAt} is not null`, lte(storedFiles.deletedAt, cut)));
}

/** Step id -> slot of the run's live files that have both (training end: the step gets `saves_file`). Names only. */
export async function runFileSlots(tx: Tx, runId: string): Promise<Map<string, string>> {
  const rows = await tx.select({ stepId: storedFiles.stepId, slot: storedFiles.slot }).from(storedFiles)
    .where(and(eq(storedFiles.runId, runId), isNull(storedFiles.deletedAt))).orderBy(storedFiles.createdAt);
  const out = new Map<string, string>();
  for (const r of rows) if (r.stepId && r.slot) out.set(r.stepId, r.slot);
  return out;
}

/** fix6 (M-2): has a live file of this run arrived tagged with this step id? */
export async function stepHasFile(tx: Tx, runId: string, stepId: string, o: { since?: number; slotted?: boolean } = {}): Promise<boolean> {
  // fix7 (MED-1): training counts only a file made at/after the act was sent (`since`, ms) and filed in a slot.
  const [r] = await tx.select({ id: storedFiles.id }).from(storedFiles)
    .where(and(eq(storedFiles.runId, runId), eq(storedFiles.stepId, stepId), isNull(storedFiles.deletedAt),
      ...(o.since !== undefined ? [gte(storedFiles.createdAt, new Date(o.since))] : []),
      ...(o.slotted ? [sql`${storedFiles.slot} is not null`] : []))).limit(1);
  return !!r;
}

/**
 * fix6 (M-2): the act that was in flight under `stepId` failed, so a file that came with it belongs to no step: its step
 * id and slot are cleared (the next act, saved under the same id, must not get it). Returns how many rows.
 */
export async function detachStepFiles(tx: Tx, runId: string, stepId: string): Promise<number> {
  const r = await tx.update(storedFiles).set({ stepId: null, slot: null })
    .where(and(eq(storedFiles.runId, runId), eq(storedFiles.stepId, stepId))).returning({ id: storedFiles.id });
  return r.length;
}

/** Of these blob keys, the ones some stored_files row (live or soft-deleted) still points to: their blobs stay. */
export async function keysInStoredFiles(tx: Tx | Db, keys: readonly string[]): Promise<Set<string>> {
  if (!keys.length) return new Set();
  const rows = await tx.select({ k: storedFiles.s3Key }).from(storedFiles).where(inArray(storedFiles.s3Key, [...keys]));
  return new Set(rows.map((r) => r.k));
}

/**
 * Feature #8 part (c): live files of THIS run in `slot`, newest first, WITH the blob key (file routes only). A download
 * or upload of the run comes before a file the owner picked for it (the resolver in apps/web/src/lib/file-slots.ts).
 */
export async function runSlotFiles(tx: Tx, runId: string, slot: string): Promise<StoredFileRow[]> {
  if (!STORED_FILE_SLOT_RE.test(slot)) return [];
  return tx.select().from(storedFiles).where(and(
    eq(storedFiles.runId, runId), eq(storedFiles.slot, slot), isNull(storedFiles.deletedAt),
  )).orderBy(desc(storedFiles.createdAt)).limit(20);
}

/** Slot names the user has a live, client-less file in (the same files latestInSlot(null) finds; names + the newest file's name per slot; never bytes). For the explorer's list. */
export async function liveSlots(tx: Tx, limit = 50): Promise<{ slot: string; name: string; guarded: boolean }[]> {
  const rows = await tx.select({ slot: storedFiles.slot, name: storedFiles.name, source: storedFiles.source }).from(storedFiles)
    .where(and(isNull(storedFiles.deletedAt), isNull(storedFiles.clientRef), sql`${storedFiles.slot} is not null`)).orderBy(desc(storedFiles.createdAt)).limit(500);
  const seen = new Map<string, { name: string; guarded: boolean }>();
  for (const r of rows) {
    if (!r.slot) continue;
    const had = seen.get(r.slot);
    // round 5 MED-A: `guarded` = every row of the slot is a download (its name was made by the guarded builder from the
    // explorer-masked label). A picked or uploaded row's slot came from elsewhere (a recipe, the owner's file name).
    if (!had) seen.set(r.slot, { name: r.name, guarded: r.source === "download" });
    else if (r.source !== "download") had.guarded = false;
  }
  return [...seen].slice(0, limit).map(([slot, v]) => ({ slot, name: v.name, guarded: v.guarded }));
}

/**
 * M2: soft delete every live file of these runs (a work session is deleted: its files follow, purged after the 30-day
 * window like any delete). Call BEFORE the runs go (their `run_id` is set null then). Returns how many.
 */
export async function softDeleteRunFiles(tx: Tx, runIds: readonly string[], now = new Date()): Promise<number> {
  if (!runIds.length) return 0;
  const r = await tx.update(storedFiles).set({ deletedAt: now })
    .where(and(inArray(storedFiles.runId, [...runIds]), isNull(storedFiles.deletedAt))).returning({ id: storedFiles.id });
  return r.length;
}

/**
 * D-dl-fix4-1: SQL condition for every evidence read: the row is NOT the twin of a soft-deleted kept file.
 * Pass the evidence id column (`evidence.id`). One helper for the result card, run page, evidence page and routes.
 */
export const evidenceNotDeletedTwin = (evidenceId: AnyColumn) =>
  sql`not exists (select 1 from stored_files sf where sf.evidence_id = ${evidenceId} and sf.deleted_at is not null)`;

/** M1: true when a SOFT-DELETED stored file is the twin of this evidence row (the owner deleted the kept file: the evidence copy is hidden too). */
export async function evidenceTwinDeleted(tx: Tx, evidenceId: string): Promise<boolean> {
  const [r] = await tx.select({ id: storedFiles.id }).from(storedFiles)
    .where(and(eq(storedFiles.evidenceId, evidenceId), sql`${storedFiles.deletedAt} is not null`)).limit(1);
  return !!r;
}

/**
 * Round 5 L1: the database clock in ms (`clock_timestamp()`: the same clock as `created_at`'s `now()`, read at this
 * moment, so it is the tightest bound below the send's commit; round 6 L1), so a
 * training act's `sentAt` and a file's `created_at` compare on one clock (no app/DB clock skew).
 */
export async function dbNowMs(tx: Tx): Promise<number> {
  const [r] = await tx.select({ ms: sql<number>`(extract(epoch from clock_timestamp()) * 1000)::float8` }).from(sql`(select 1) as one`);
  const ms = Number(r?.ms);
  return Number.isFinite(ms) ? ms : Date.now();
}
