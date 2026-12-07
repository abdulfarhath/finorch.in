/**
 * CORE2-2 (SPEC-5 §6.3 retry_step, D-core2-2b): "type it again" in a REPLAY run. The replay loop picks up at the step
 * after `runs.confirmed_step_id` (packages/db resumePoint), so a redo moves that mark back to the step before the last
 * TYPE / SELECT step done, cancels the open wait (the approve card: nothing is clicked) and runs again: the step types
 * its value again (the extension clears the field first and reads it back), then Send is asked again (D-cc2).
 * D-rev22: cancel = the wait row ends and any earlier [Yes] is forgotten; the loop never reads that ended SUBMIT wait
 * as the send (loop.ts confirms a SUBMIT / SEND step only after [Yes] or a send seen on the page).
 */
import { closeGate, eq, isTerminal, loadVerifiedSkill, runs, transition, type Tx } from "@orchesh/db";
import { zRunStatus } from "@orchesh/shared";
import { forgetApproval } from "./approvals";

/** The step id to set as confirmed so the last typing step runs again; undefined: nothing to redo. Pure. */
export function redoMark(steps: readonly { id: string; op?: string }[], confirmed: string | null): string | null | undefined {
  const at = confirmed ? steps.findIndex((s) => s.id === confirmed) : -1;
  for (let i = at; i >= 0; i--) {
    if (steps[i]!.op === "TYPE" || steps[i]!.op === "SELECT") return i > 0 ? steps[i - 1]!.id : null;
  }
  return undefined;
}

/** Redo the last typing step of replay run `runId`. null: not a live replay run, or no typing step is done yet. */
export async function redoReplayStep(tx: Tx, runId: string) {
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, skillId: runs.skillId, confirmed: runs.confirmedStepId }).from(runs).where(eq(runs.id, runId)).for("update");
  if (!r || r.mode !== "replay" || !r.skillId || isTerminal(r.status)) return null;
  const skill = await tx.transaction((sp) => loadVerifiedSkill(sp, r.skillId!)).catch(() => null);
  const mark = skill ? redoMark(skill.recipe.steps, r.confirmed) : undefined;
  if (mark === undefined) return null;
  await tx.update(runs).set({ confirmedStepId: mark }).where(eq(runs.id, runId));
  forgetApproval(runId);
  if (r.status === zRunStatus.enum.waiting_human) return closeGate(tx, runId);
  return r.status === zRunStatus.enum.running ? { id: runId, status: r.status } : transition(tx, runId, zRunStatus.enum.running);
}
