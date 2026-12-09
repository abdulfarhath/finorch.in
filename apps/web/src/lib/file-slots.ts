/**
 * Feature #8 (c)+(d): which file fills a file slot (`file.<snake>`) of a run's UPLOAD step. ONE function, used by the
 * extension's file route (the bytes), the engine's "what is missing" check (names only) and the explorer's list.
 *
 * Order (code only, no word lists; first hit wins):
 *   1. a session file of that name (the owner's own upload for this work),
 *   2. a stored file in the slot from THIS run (a download or upload earlier in the same run),
 *   3. a stored file the owner picked for this run (source "picked", runId = this run; its own copy of the bytes),
 *
 * H2: NO "newest file in the slot" fallback. A file of another run (maybe another client's) is never used without the
 * owner: a run that has none of 1-3 asks, and the owner can pick an older file (3). Same for the route, the missing
 * check and the training loop, because they all call this function.
 *
 * PRIVACY (R2, R3): this returns metadata and the blob key. Only the file route reads the bytes, to hand them to the
 * extension (code sets the file on the page). The AI is given slot names and masked file names, never content.
 * Every query runs in the caller's `withUser` transaction: another user's file reads as "not found" (R1).
 */
import { createHash, randomUUID } from "node:crypto";
import {
  STORED_FILE_SLOT_RE, anyValueCheck, insertStoredFile, isTerminal, liveSlots, loadVerifiedSkill, runSlotFiles, runs, sessionFile, storedFileForRead,
  and, eq, type Tx,
} from "@orchesh/db";
import { DOWNLOAD_MAX_BYTES, DOWNLOAD_TYPES, aiFileName } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { auditAs } from "./audit";
import { LIST_CHECK_CAP, memoCheck, slotHoldsValue, slotListSafe, textHoldsValue, type ValueCheck } from "./file-slot-name";
import { sessionFileNames } from "./sessions";

export type SlotVia = "session" | "run" | "picked";
export interface SlotFile { via: SlotVia; s3Key: string; mime: string; name: string; size: number; sha256: string }

/** Types a file route may hand to the extension: the session-file types and every download type. */
export const UPLOAD_MIME: ReadonlySet<string> = new Set([
  "application/pdf", "image/jpeg", "image/png", "application/json", "application/xml", "text/xml", "application/zip",
  ...Object.values(DOWNLOAD_TYPES).map((t) => t.mime),
]);

/** The file for `slot` in this run, or null. `clientRef` is kept for the day runs have a client; no fallback uses it (H2). */
export async function resolveFileSlot(
  tx: Tx, o: { runId: string; sessionId: string | null; slot: string; clientRef?: string | null },
): Promise<SlotFile | null> {
  if (!STORED_FILE_SLOT_RE.test(o.slot)) return null;
  const s = await sessionFile(tx, o.sessionId, o.slot);
  if (s) return { via: "session", s3Key: s.s3Key, mime: s.mime, name: s.fileName, size: s.size, sha256: s.sha256 };
  const mine = await runSlotFiles(tx, o.runId, o.slot);
  const own = mine.find((r) => r.source !== "picked");
  if (own) return { via: "run", s3Key: own.s3Key, mime: own.mime, name: own.name, size: own.size, sha256: own.sha256 };
  const picked = mine.find((r) => r.source === "picked");
  if (picked) return { via: "picked", s3Key: picked.s3Key, mime: picked.mime, name: picked.name, size: picked.size, sha256: picked.sha256 };
  return null;
}

/** Does any file fill the slot? (the engine's missing check; no bytes). */
export const hasFileSlot = async (tx: Tx, o: { runId: string; sessionId: string | null; slot: string; clientRef?: string | null }) =>
  (await resolveFileSlot(tx, o)) !== null;

/**
 * Slot names the explorer may name for an UPLOAD (R2): the session's files (labelled with the owner's file name, as
 * before) and the user's stored slots (labelled with the newest file's name, masked by aiFileName). Names only.
 */
/** Round 6 M1: bounds of the full value check in one listing (picked slots; download slots use the cheap check). */
export const UNGUARDED_LIST_MAX = 10;
export const UNGUARDED_PARTS_MAX = 6;

export async function fileSlotNames(tx: Tx, sessionId: string, check?: ValueCheck, build?: () => Promise<ValueCheck>): Promise<{ name: string; label: string }[]> {
  const rows = await sessionFileNames(tx, sessionId);
  const have = new Set(rows.map((f) => f.name));
  const stored = (await liveSlots(tx)).filter((s) => !have.has(s.slot));
  // fix5 M-1: the user-wide check is built only when a name needs it (a session file or a stored slot), once, and memoised
  // for every name of this call (50 slots x their windows hash each distinct text once).
  if (!rows.length && !stored.length) return [];
  const holds = memoCheck(check ?? (await (build ?? (() => anyValueCheck(tx)))()));
  // L-3: a session file's name is the owner's own file name: masked like a stored slot's (aiFileName), dropped from the
  // label when it holds a value of the user; a session name that holds a value is not listed at all.
  const session = rows.filter((f) => !slotHoldsValue(f.name, holds))
    .map((f) => ({ name: f.name, label: textHoldsValue(f.label, holds) ? "" : aiFileName(f.label) }));
  // H1: a stored slot whose name looks like it holds a value (an older version saved it) is never listed to the AI.
  // fix3 H-A: slots come from ALL the user's runs, so they are checked against ALL the user's values (the caller's RLS view).
  // fix7 (MED-2, D-dl-fix7-2): the listing runs every explorer turn: the cheap check (slots were made by the guarded builder).
  const budget = { left: LIST_CHECK_CAP };
  // round 5 MED-A (D-dl-fix8-1): only a slot that only downloads made (the guarded builder) gets the cheap check; a slot of a
  // picked or uploaded row (its name came from a recipe or the owner's file name) gets the full check. Few such slots exist.
  // Round 6 M1 (D-dl-fix8-3): the full check is costly, so it has its own budget: at most UNGUARDED_LIST_MAX slots per call,
  // each of at most UNGUARDED_PARTS_MAX parts; any other unguarded slot is not listed (fail closed: the run asks instead).
  let full = UNGUARDED_LIST_MAX;
  const safe = (s: { slot: string; guarded: boolean }) => {
    if (s.guarded) return slotListSafe(s.slot, holds, budget);
    if (full <= 0 || s.slot.split("_").length > UNGUARDED_PARTS_MAX) return false;
    full -= 1;
    return !slotHoldsValue(s.slot, holds);
  };
  return [...session, ...stored.filter(safe).map((s) => ({ name: s.slot, label: aiFileName(s.name) }))];
}

export class PickFileError extends Error {}

/** Does this run use file slot `slot`: a step of its saved skill uploads it, or the learning run asks for / acts with it. */
export async function runNeedsSlot(
  tx: Tx, run: { skillId: string | null; loopState: { training?: { ask?: string[]; inFlight?: { file?: string }; manual?: { file?: string } } } }, slot: string,
): Promise<boolean> {
  const tr = run.loopState.training;
  if (tr && ((tr.ask ?? []).includes(slot) || tr.inFlight?.file === slot || tr.manual?.file === slot)) return true;
  if (!run.skillId) return false;
  // round 7 LOW: in a savepoint, as every other caller, so a failed read never aborts the caller's transaction (fail closed).
  const recipe = await tx.transaction((sp) => loadVerifiedSkill(sp, run.skillId!)).then((k) => k.recipe).catch(() => null);
  return !!recipe?.steps.some((st) => st.file === slot);
}

/** Cleanups for side effects outside the database (blobs). The caller runs them when its transaction does not commit (L2). */
export type Undo = (() => Promise<void>)[];
export const runUndo = async (undo: Undo): Promise<void> => {
  for (const u of undo.splice(0)) await u().catch(() => undefined);
};

/**
 * The owner picks one of their stored files for a run's file slot. The bytes are COPIED to a new blob under the run
 * (so a later delete of the original does not break this run), and a "picked" stored_files row names the slot.
 * Refused (plain words): not the owner's file / run (RLS), run ended, bad slot, bytes missing or changed.
 * `undo` collects the blob cleanup for a transaction that does not commit (L2; runUndo).
 */
export async function pickStoredFile(tx: Tx, user: { id: string }, i: { runId: string; slot: string; fileId: string }, undo: Undo = []): Promise<{ id: string }> {
  if (!STORED_FILE_SLOT_RE.test(i.slot)) throw new PickFileError("That file slot is not known.");
  const [run] = await tx.select({ id: runs.id, status: runs.status, skillId: runs.skillId, loopState: runs.loopState }).from(runs)
    .where(and(eq(runs.id, i.runId), eq(runs.userId, user.id))).limit(1);
  if (!run) throw new PickFileError("This run is not yours.");
  if (isTerminal(run.status)) throw new PickFileError("This run has ended.");
  // Round 6 M1: only a slot this run needs (its saved steps' files, or what the learning run asks / has in hand) can be
  // picked: a pick never adds arbitrary slot names to the user's listing.
  if (!(await runNeedsSlot(tx, run, i.slot))) throw new PickFileError("That file slot is not known.");
  const src = await storedFileForRead(tx, i.fileId);
  if (!src || src.userId !== user.id) throw new PickFileError("This file is not available.");
  if (src.size > DOWNLOAD_MAX_BYTES || !UPLOAD_MIME.has(src.mime)) throw new PickFileError("This file cannot be uploaded.");
  const store = blobStoreFromEnv();
  const bytes = await store.get(src.s3Key).catch(() => null);
  if (!bytes || bytes.length === 0 || createHash("sha256").update(bytes).digest("hex") !== src.sha256) throw new PickFileError("This file is not available.");
  const key = `u/${user.id}/r/${i.runId}/p/${randomUUID()}`;
  await store.put(key, bytes, src.mime);
  // L2: the blob is written inside the caller's transaction. If that transaction rolls back after this point (a later
  // statement fails, or the commit does), the caller runs `undo` and the blob goes with it: no orphan.
  undo.push(() => store.delete(key));
  try {
    const id = await insertStoredFile(tx, {
      userId: user.id, runId: i.runId, stepId: null, clientRef: src.clientRef, slot: i.slot, source: "picked",
      name: src.name, size: bytes.length, mime: src.mime, type: src.type, sha256: src.sha256, s3Key: key,
    });
    await auditAs(tx, { userId: user.id, actor: "user" }, "run.file.pick", i.runId, i.slot);
    return { id };
  } catch (e) {
    await store.delete(key).catch(() => undefined);
    throw e;
  }
}
