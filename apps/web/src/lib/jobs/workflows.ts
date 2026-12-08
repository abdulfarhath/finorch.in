/**
 * #5 WORKFLOWS (D-wf1): the minute tick. (1) A workflow whose `next_due_at` has come starts a run with trigger "schedule" as
 * its owner (under RLS), and `next_due_at` moves to the next time of its cron line in Asia/Kolkata. The date moves FIRST,
 * in its own transaction, so a start that fails (a version that no longer verifies, R8) is not tried again every minute;
 * a server that was down runs a missed workflow once, never once per missed time. (2) A run whose `wake_at` has come (a wait
 * block ended) goes on. Reads on the jobs pool (BYPASSRLS: ids and dates only); every write runs under withUser as the
 * owner. (3) M3, a sweep: the in-process run-status listener can miss an end (another process, a timer that fired before the
 * commit), so a running / waiting run whose current block's skill runs are ALL ended is resumed here; and a send left half
 * way is recovered (engine.recoverSends: not yet sent runs again, maybe sent fails with a note). The clock is injected so the bench and the unit tests need no waiting. Logs name counts only.
 */
import { and, audit, eq, inArray, isNotNull, isTerminal, runs, sql, withUser, workflowRuns, workflows, type Db } from "@orchesh/db";
import { appDb } from "../db";
import { nextDue } from "../workflows/cron";
import { advance, recoverSends, resumeFromRun, startWorkflowRun } from "../workflows/engine";

export async function workflowsJob(jobs: Db, _intervalMs: number, now: () => Date = () => new Date()): Promise<string> {
  const at = now();
  const due = await jobs.select({ id: workflows.id, userId: workflows.userId, schedule: workflows.schedule }).from(workflows)
    .where(and(eq(workflows.archived, false), isNotNull(workflows.nextDueAt), sql`${workflows.nextDueAt} <= ${at}`, isNotNull(workflows.schedule)));
  let started = 0;
  let refused = 0;
  for (const w of due) {
    try {
      await withUser(appDb(), w.userId, (tx) => tx.update(workflows).set({ nextDueAt: nextDue(w.schedule!, at), updatedAt: new Date() }).where(eq(workflows.id, w.id)));
    } catch (e) {
      console.error(`workflows: could not move the schedule of ${w.id}:`, e instanceof Error ? e.name : "error");
      refused++;
      continue;
    }
    try {
      await withUser(appDb(), w.userId, (tx) => startWorkflowRun(tx, w.userId, w.id, { trigger: "schedule" }));
      started++;
    } catch (e) {
      refused++;
      console.error(`workflows: scheduled run of ${w.id} was not started:`, e instanceof Error ? e.name : "error");
      await withUser(appDb(), w.userId, (tx) => audit(tx, { userId: w.userId, actor: "system", action: "workflow.run.refused", target: w.id, detail: "schedule" })).catch(() => undefined);
    }
  }
  const asleep = await jobs.select({ id: workflowRuns.id, userId: workflowRuns.userId }).from(workflowRuns)
    .where(and(eq(workflowRuns.status, "running"), isNotNull(workflowRuns.wakeAt), sql`${workflowRuns.wakeAt} <= ${at}`));
  let woke = 0;
  for (const r of asleep) {
    try {
      await withUser(appDb(), r.userId, (tx) => advance(tx, r.id, at));
      woke++;
    } catch (e) {
      console.error(`workflows: waking ${r.id} failed:`, e instanceof Error ? e.name : "error");
    }
  }
  let swept = 0;
  // shortcut: the sweep reads at most 200 open runs per tick — upgrade: page through by id, or index runs by "current block ended" so the sweep reads only those
  const going = await jobs.select({ id: workflowRuns.id, userId: workflowRuns.userId, cursor: workflowRuns.cursor, blocks: workflowRuns.blocks }).from(workflowRuns)
    .where(inArray(workflowRuns.status, ["running", "waiting_owner"])).limit(200);
  for (const r of going) {
    const st = r.blocks[r.cursor];
    try {
      if (st?.send && st.send !== "sent") {
        await withUser(appDb(), r.userId, (tx) => recoverSends(tx, r.id, at));
        swept++;
      } else if (st?.runIds?.length && (st.status === "running" || st.status === "waiting_owner")) {
        const rows = await jobs.select({ status: runs.status }).from(runs).where(inArray(runs.id, st.runIds));
        if (rows.length > 0 && rows.every((x) => isTerminal(x.status))) {
          await withUser(appDb(), r.userId, (tx) => resumeFromRun(tx, r.id));
          swept++;
        }
      }
    } catch (e) {
      console.error(`workflows: sweeping ${r.id} failed:`, e instanceof Error ? e.name : "error");
    }
  }
  return `due ${due.length}, started ${started}, refused ${refused}, woke ${woke}, swept ${swept}`;
}
