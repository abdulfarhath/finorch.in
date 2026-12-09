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
import { and, asc, audit, eq, inArray, isNotNull, isTerminal, runs, sql, withUser, workflowRuns, workflows, type Db } from "@orchesh/db";
import type { WorkflowBlockState } from "@orchesh/shared";
import { appDb } from "../db";
import { nextDue } from "../workflows/cron";
import { advance, recoverSends, resumeFromRun, retryBlock, startWorkflowRun } from "../workflows/engine";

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
  // LOW-5: only open runs whose CURRENT block has a send in flight or skill runs going can need the sweep, so SQL keeps just those
  // (`blocks -> cursor` has `send` or `runIds`), oldest `updated_at` first, read a page at a time by keyset (updated_at, id).
  // shortcut: at most SWEEP_PAGES pages (SWEEP_PAGE runs each) per tick, oldest first — upgrade: a column or index for "current block waits on a send / skill run" so a long-waiting run (a skill run that takes days) does not sit at the front of every tick
  const SWEEP_PAGE = 200;
  const SWEEP_PAGES = 20;
  const seen = new Set<string>();
  let after: { at: Date; id: string } | null = null;
  for (let page = 0; page < SWEEP_PAGES; page++) {
    const going: { id: string; userId: string; cursor: number; blocks: WorkflowBlockState[]; updatedAt: Date }[] = await jobs
      .select({ id: workflowRuns.id, userId: workflowRuns.userId, cursor: workflowRuns.cursor, blocks: workflowRuns.blocks, updatedAt: workflowRuns.updatedAt }).from(workflowRuns)
      .where(and(
        inArray(workflowRuns.status, ["running", "waiting_owner"]),
        sql`jsonb_exists_any(${workflowRuns.blocks} -> ${workflowRuns.cursor}, array['send', 'runIds'])`,
        // D-integ-review2 (LOW-1): a block held for the owner's government Submit is not swept while that Submit is still owed (no
        // work, no write each tick); once the owner answers (recorded or "nothing to submit") it is swept like any other.
        sql`not (coalesce(${workflowRuns.blocks} -> ${workflowRuns.cursor} ->> 'held', '') = 'true' and exists (
          select 1 from runs k where k.id::text in (select jsonb_array_elements_text(${workflowRuns.blocks} -> ${workflowRuns.cursor} -> 'runIds'))
            and k.status = 'done' and k.gov_submit_owed and k.owner_submit_at is null))`,
        after ? sql`(${workflowRuns.updatedAt}, ${workflowRuns.id}) > (${after.at.toISOString()}::timestamptz, ${after.id}::uuid)` : undefined,
      ))
      .orderBy(asc(workflowRuns.updatedAt), asc(workflowRuns.id)).limit(SWEEP_PAGE);
    for (const r of going) {
      if (seen.has(r.id)) continue; // a run the sweep just changed moves to the end of the order: not twice in one tick
      seen.add(r.id);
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
    const last = going[going.length - 1];
    if (going.length < SWEEP_PAGE || !last) break;
    after = { at: last.updatedAt, id: last.id };
  }
  // D-wf10 (b), the safety net: a run waits for the owner (`waiting_owner`) but its current block's question is no longer open: the
  // ask was answered (the resume threw), closed, is gone, or the run is linked to another run's card that is no longer pending.
  // The run is driven again as its owner: it sends, or fails with the owner's No, or posts a card of its own. Skill blocks
  // (runIds: the skill run waits for the owner) and sends are not asks and are left to the sweep above.
  // shortcut: one page (STRAND_PAGE) per tick, oldest first — upgrade: page by keyset as the sweep above does
  const STRAND_PAGE = 200;
  const stranded = await jobs.execute(sql`select r.id as id, r.user_id as user_id, r.blocks -> r.cursor ->> 'id' as block_id
    from workflow_runs r
    where r.status = 'waiting_owner'
      and not jsonb_exists_any(r.blocks -> r.cursor, array['send', 'runIds'])
      and not exists (
        select 1 from workflow_asks a
        where a.workflow_run_id = r.id and a.block_id = r.blocks -> r.cursor ->> 'id' and a.status = 'pending'
          and (a.via_ask_id is null or exists (select 1 from workflow_asks v where v.id = a.via_ask_id and v.status = 'pending')))
    order by r.updated_at, r.id limit ${STRAND_PAGE}`);
  let redriven = 0;
  for (const r of stranded.rows as { id: string; user_id: string; block_id: string | null }[]) {
    if (seen.has(r.id)) continue;
    try {
      await withUser(appDb(), r.user_id, (tx) => retryBlock(tx, r.id, r.block_id ?? undefined));
      redriven++;
    } catch (e) {
      console.error(`workflows: re-driving ${r.id} failed:`, e instanceof Error ? e.name : "error");
    }
  }
  return `due ${due.length}, started ${started}, refused ${refused}, woke ${woke}, swept ${swept}${redriven ? `, redriven ${redriven}` : ""}`;
}
