/**
 * Run controls the run page needs that the engine stream owns (pause / resume / take over / retry / field review
 * confirm of a training run). ONE adapter, so the page never imports the engine directly.
 * Pause / resume / stop stay on `controlRun`. Take over and retry call engine/api.ts first;
 * shortcut: while engine/api.ts throws EngineNotBuiltError, take over = pause + audit row and retry = a new run in the
 * same session — upgrade: drop the fallbacks when the training branch fills engine/api.ts.
 * Every function takes the tx from `withRequestUser` (RLS) and throws RunError on a refusal.
 */
import { createRun, eq, RunError, runs, skills, type Tx } from "@orchesh/db";
import { zRunStatus } from "@orchesh/shared";
import { auditAs } from "./audit";
import * as engine from "./engine/api";
import { controlRun } from "./runs";

export type Who = { userId: string; actor: string };
export type ControlledRun = { id: string; status: (typeof runs.$inferSelect)["status"] };

const S = zRunStatus.enum;

/** Hold the run: no `do` is sent until resume. */
export const pauseRun = (tx: Tx, who: Who, runId: string): Promise<ControlledRun> => controlRun(tx, who, runId, "pause");

/** Go on after a pause (back to waiting_human when a gate is still open). */
export const resumeRun = (tx: Tx, who: Who, runId: string): Promise<ControlledRun> => controlRun(tx, who, runId, "resume");

/** The user takes the tab: the AI stops acting until resume (same hold as pause, audited as a take over). */
export async function takeOverRun(tx: Tx, who: Who, runId: string): Promise<ControlledRun> {
  try {
    await engine.takeOverRun(tx, { id: who.userId }, runId);
    const [r] = await tx.select({ id: runs.id, status: runs.status }).from(runs).where(eq(runs.id, runId));
    if (!r) throw new RunError("not_found", "Run not found.");
    return r;
  } catch (e) {
    if (!(e instanceof engine.EngineNotBuiltError)) throw e;
  }
  const run = await controlRun(tx, who, runId, "pause");
  await auditAs(tx, who, "run.take_over", runId, run.status);
  return run;
}

/** Run the same order again in the same session: a new run of the same soldier (or the same training goal). */
export async function retryRun(tx: Tx, who: Who, runId: string): Promise<{ runId: string }> {
  try {
    return await engine.retryRun(tx, { id: who.userId }, { runId });
  } catch (e) {
    if (!(e instanceof engine.EngineNotBuiltError)) throw e;
  }
  const [old] = await tx.select({
    sessionId: runs.sessionId, mode: runs.mode, goal: runs.goal, subagentId: skills.subagentId,
  }).from(runs).leftJoin(skills, eq(skills.id, runs.skillId)).where(eq(runs.id, runId));
  if (!old) throw new RunError("not_found", "Run not found.");
  const run = await createRun(tx, {
    userId: who.userId, sessionId: old.sessionId, mode: old.mode, subagentId: old.subagentId, goal: old.goal,
  });
  await auditAs(tx, who, "run.retry", run.id, runId);
  return { runId: run.id };
}

/**
 * Field review of a TRAINING run (no skill, so no fieldmap): the user checked the names, the run goes on and stops
 * at the SUBMIT gate, where the user submits (R4). Skill runs use approveReview (runs/[id]/review/actions.ts).
 */
export async function confirmTrainingReview(tx: Tx, who: Who, runId: string): Promise<ControlledRun> {
  const [locked] = await tx.select({ status: runs.status, skillId: runs.skillId }).from(runs).where(eq(runs.id, runId)).for("update");
  if (!locked) throw new RunError("not_found", "Run not found.");
  if (locked.skillId) throw new RunError("conflict", "This run has a saved soldier: use its field review.");
  if (locked.status !== S.ready_to_submit) throw new RunError("conflict", "This run is not waiting for a field check.");
  await auditAs(tx, who, "run.review.approve", runId, "training");
  return controlRun(tx, who, runId, "resume");
}
