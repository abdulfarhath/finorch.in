/**
 * #5 WORKFLOWS (D-wf1): a skill run that a workflow block started changes status: the workflow run goes on. ONE listener
 * per process (same pattern as lib/task-end.ts): the workflow run is found by the run id in its blocks on the jobs pool
 * (BYPASSRLS, ids only), then the work happens under RLS as the owner. Ids only are logged.
 */
import { sql, withUser, workflowRuns } from "@orchesh/db";
import { appDb, dbFor } from "../db";
import { later } from "../later";
import { onRunStatus } from "../runs";
import { resumeFromRun, retryBlock } from "./engine";
import { onOwnerAnswered } from "./owner-ask";

/** The workflow run whose current block holds this skill run (owner and id), or null. Jobs pool. */
async function workflowRunOf(runId: string): Promise<{ id: string; userId: string } | null> {
  const [r] = await dbFor("JOBS_DATABASE_URL").select({ id: workflowRuns.id, userId: workflowRuns.userId }).from(workflowRuns)
    .where(sql`${workflowRuns.status} in ('running', 'waiting_owner') and ${workflowRuns.blocks} @> ${JSON.stringify([{ runIds: [runId] }])}::jsonb`)
    .limit(1);
  return r ?? null;
}

/** One skill run changed: resume its workflow run (a no-op when no workflow holds it, or its other runs still go). */
export async function onSkillRunStatus(runId: string, status: string): Promise<void> {
  const w = await workflowRunOf(runId);
  if (!w) return;
  await withUser(appDb(), w.userId, (tx) => resumeFromRun(tx, w.id, status));
}

const hooked = globalThis as unknown as { finorchWorkflowListenerHooked?: boolean };
if (!hooked.finorchWorkflowListenerHooked) {
  hooked.finorchWorkflowListenerHooked = true;
  // shortcut: only in-process run-status listeners tell the engine a skill run ended (as lib/runs.ts) — upgrade: Postgres LISTEN/NOTIFY so any app process resumes the workflow
  onRunStatus((runId, status) => {
    later("workflow resume", () => onSkillRunStatus(runId, status).catch((e: unknown) => console.error(`workflows: resume for run ${runId} failed:`, e instanceof Error ? e.name : "error")));
  });
}

// #14: the owner answered a new-recipient / new-URL question (runs inside the Yes / No transaction, the same tx: no nested
// one). The same block runs again: Yes now sends, No finds the target "deny" and fails the block.
const askHooked = globalThis as unknown as { finorchWorkflowAskHooked?: boolean };
if (!askHooked.finorchWorkflowAskHooked) {
  askHooked.finorchWorkflowAskHooked = true;
  onOwnerAnswered(async (tx, a) => { await retryBlock(tx, a.workflowRunId); });
}
