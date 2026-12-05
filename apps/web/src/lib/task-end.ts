/**
 * M3 D1: a run that ends (done, failed, stopped) marks its chat's task done in `chat_task_state`; the follow-up window
 * (lib/chat-turn.ts FOLLOW_UP_MS) starts then. One status listener per process, like engine/training.ts. The run's
 * owner is read once on the jobs pool (the A-36 pattern); the write runs under RLS as that owner. Ids and a host only.
 */
import { eq, isTerminal, markTaskDone, runs, withUser } from "@orchesh/db";
import { appDb, dbFor } from "./db";
import { onRunStatus } from "./runs";

export async function taskEnded(runId: string): Promise<void> {
  const [r] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) return;
  await withUser(appDb(), r.userId, (tx) => markTaskDone(tx, runId, r.ls.site ?? null));
}

const hooked = globalThis as unknown as { orcheshTaskEndHooked?: boolean };
if (!hooked.orcheshTaskEndHooked) {
  hooked.orcheshTaskEndHooked = true;
  onRunStatus((runId, status) => {
    if (!isTerminal(status)) return;
    void taskEnded(runId).catch((e: unknown) => console.error(`task state: end failed for run ${runId}:`, e instanceof Error ? e.name : "error"));
  });
}
