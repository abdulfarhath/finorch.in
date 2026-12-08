/**
 * Lane rules #11: the per-run audit trail (table run_trail, 0033). One row per step event: action, the target's saved
 * label, the value's NAME, outcome, time taken, a short repair note. R2/R3: the writer has NO free value field. The
 * only text that can carry anything is the target label (a saved, static label, cut to 120) and the repair note (a
 * code word); the value is named (`session.x`) and the name must match the name pattern or the row is refused.
 * Masked step screenshots are reserved (`shotKey`, always null here): filled only when lane/quality's masking is
 * merged, never an unmasked image (the table refuses a shot key without `shot_masked`).
 * Every function runs in the caller's transaction (withUser, RLS), so another user's run reads as not found.
 */
import { asc, eq, sql } from "drizzle-orm";
import { SESSION_FILE_RE, SESSION_VALUE_RE } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { RunError } from "./runs.ts";
import { runTrail, runs } from "./schema.ts";

/** What a trail row says happened. Format only (no word list): the table checks the same patterns. */
const ACTION_RE = /^[A-Z_]{2,24}$/;
const OUTCOME_RE = /^[a-z_]{2,24}$/;
/** Printable text in any script (curly quote, rupee sign, Hindi), no control characters. */
const NOTE_RE = /^[^\p{Cc}]{1,200}$/u;
const CTRL_RE = /\p{Cc}/gu;
export const TRAIL_LABEL_MAX = 120;
export const TRAIL_NOTE_MAX = 200;

/** A trail row to write. There is no field for a value: a value is only ever named. */
export interface TrailInput {
  stepId?: string | null;
  /** The recipe op (CLICK, TYPE, SELECT, UPLOAD, WAIT ...) or GATE. */
  action: string;
  /** The step's saved target label (static label text, never a value). */
  target?: string | null;
  /** `session.x` / `file.x`: the NAME of the value the step uses. */
  valueName?: string | null;
  /** ok, failed, human, gate, repaired ... */
  outcome: string;
  ms?: number | null;
  /** A short code-made note ("repaired by AI", "failure: no_match"). Never a value. */
  repairNote?: string | null;
}

export class TrailError extends Error {
  constructor(message: string) { super(message); this.name = "TrailError"; }
}

/** The row as it is stored, or TrailError when anything in it is value-like. Pure. */
export function guardTrail(i: TrailInput) {
  if (!ACTION_RE.test(i.action)) throw new TrailError("trail: action is not an action name");
  if (!OUTCOME_RE.test(i.outcome)) throw new TrailError("trail: outcome is not an outcome name");
  const name = i.valueName ?? null;
  if (name !== null && !SESSION_VALUE_RE.test(name) && !SESSION_FILE_RE.test(name)) throw new TrailError("trail: a value is only ever named (session.x)");
  const note = i.repairNote ?? null;
  if (note !== null && !NOTE_RE.test(note)) throw new TrailError("trail: the repair note is not plain text");
  // Labels: control characters become spaces, then the whitespace is tidied (any script is kept).
  const target = i.target == null ? null : i.target.replace(CTRL_RE, " ").replace(/\s+/g, " ").trim().slice(0, TRAIL_LABEL_MAX) || null;
  const ms = i.ms == null || !Number.isFinite(i.ms) ? null : Math.max(0, Math.min(2_147_000_000, Math.round(i.ms)));
  return { stepId: i.stepId ?? null, action: i.action, targetLabel: target, valueName: name, outcome: i.outcome, ms, repairNote: note };
}

/**
 * Appends one trail row to a run (seq = next number of that run). `userId` is the run's owner (RLS checks it).
 * Throws TrailError (nothing written) when the row is value-like.
 * Two writers on one run (the loop and a gate report) are serialised by a transaction-scoped advisory lock on the run
 * before seq = max + 1 is read, so their seq numbers differ. The caller (`writeTrail`, engine/trail-hook.ts) runs this
 * inside a savepoint, so even an unexpected database error here never aborts the caller's transaction.
 */
export async function addTrail(tx: Tx, runId: string, userId: string, i: TrailInput) {
  const row = guardTrail(i);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"run_trail:" + runId}, 0))`);
  await tx.insert(runTrail).values({
    ...row, userId, runId,
    seq: sql`(select coalesce(max(${runTrail.seq}), 0) + 1 from ${runTrail} where ${runTrail.runId} = ${runId})`,
    shotKey: null, shotMasked: false, // shortcut: no step screenshot stored — upgrade: masked shots after lane/quality merges (SHORTCUTS 324); reserved: masked step screenshot, filled only when lane/quality's masking is merged
  });
}

/** One row of the timeline and of both exports. */
export interface TrailRow {
  seq: number;
  at: string; // ISO time
  action: string;
  target: string | null;
  valueName: string | null;
  outcome: string;
  ms: number | null;
  repairNote: string | null;
}

/** The run's trail in order, under the caller's RLS: another user's run is RunError("not_found"). The ONE rows function for the page and the exports. */
export async function trailRows(tx: Tx, runId: string): Promise<TrailRow[]> {
  const [run] = await tx.select({ id: runs.id }).from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  const rows = await tx.select().from(runTrail).where(eq(runTrail.runId, runId)).orderBy(asc(runTrail.seq));
  return rows.map((r) => ({
    seq: r.seq, at: r.at.toISOString(), action: r.action, target: r.targetLabel, valueName: r.valueName,
    outcome: r.outcome, ms: r.ms, repairNote: r.repairNote,
  }));
}

/** The oldest time a trail row of a user may have (retention); null = keep while the run exists (days 0 or not a number). Pure. */
export function trailCutoff(days: number | undefined, now: Date, fallback: number): Date | null {
  const d = days ?? fallback;
  if (!Number.isFinite(d) || d <= 0) return null;
  return new Date(now.getTime() - Math.floor(d) * 86_400_000);
}
