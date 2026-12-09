/**
 * #6 loop over a list: a list row follows its run. One status listener per process (the task-end pattern): the run's owner
 * is read on the jobs pool (ids only), then the row and the list are changed under RLS as that owner. The run's CURRENT status
 * is read again (events may arrive late or out of order), so the row always ends on the run's real state.
 */
import { eq, listRows, runs, withUser } from "@orchesh/db";
import { appDb, dbFor } from "../db";
import { later } from "../later";
import { onRunStatus } from "../runs";
import { rowRunChanged } from "./driver";

export async function listRunChanged(runId: string): Promise<void> {
  const jobs = dbFor("JOBS_DATABASE_URL");
  const [row] = await jobs.select({ userId: listRows.userId }).from(listRows).where(eq(listRows.runId, runId)).limit(1);
  if (!row) return; // not a list row's run (almost every run)
  await withUser(appDb(), row.userId, async (tx) => {
    const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    if (r) await rowRunChanged(tx, runId, r.status);
  });
}

const hooked = globalThis as unknown as { orcheshListHooked?: boolean };
if (!hooked.orcheshListHooked) {
  hooked.orcheshListHooked = true;
  onRunStatus((runId) => {
    later("list row", () => listRunChanged(runId).catch((e: unknown) => console.error(`list: row update failed for run ${runId}:`, e instanceof Error ? e.name : "error")));
  });
}
