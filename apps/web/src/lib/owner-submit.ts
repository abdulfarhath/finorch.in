/**
 * D-integ-review2 (closes SHORTCUTS 378): the owner's [I submitted it] / [Nothing to submit] on a government run that ended before
 * the owner's own Submit (engine/loop.ts posts the card). The answer is written once under RLS (gov.ts ownerSubmitAnswer, audited);
 * then a workflow run whose block holds for this run goes on in the same transaction (engine.resumeFromRun: the block is finished
 * again and, the Submit no longer owed, it is done). A chat list paused for the row stays paused until the owner's Resume.
 */
import { sql, workflowRuns, type Tx } from "@orchesh/db";
import { ownerSubmitAnswer } from "./gov";
import { resumeFromRun } from "./workflows/engine";

export async function ownerSubmitPressed(tx: Tx, userId: string, runId: string, submitted: boolean): Promise<{ status: string } | { live: true } | null> {
  const r = await ownerSubmitAnswer(tx, userId, runId, submitted);
  if (!r || "live" in r) return r; // not found / answered, or (D-integ-review3) the run has not ended: nothing written
  const held = await tx.select({ id: workflowRuns.id }).from(workflowRuns)
    .where(sql`${workflowRuns.status} = 'waiting_owner' and ${workflowRuns.blocks} @> ${JSON.stringify([{ runIds: [runId] }])}::jsonb`);
  for (const w of held) {
    try {
      await tx.transaction((sp) => resumeFromRun(sp, w.id));
    } catch (e) {
      console.error("owner submit: a workflow could not go on:", e instanceof Error ? e.name : "error"); // the sweep tries again
    }
  }
  return r;
}
