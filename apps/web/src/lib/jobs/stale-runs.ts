/**
 * Stale run reaper (D-103). A training or replay run that is still live (not done / failed / stopped) but has had no
 * extension connection and no state change (runs.updated_at) for more than STALE_MS can never go on by itself (its
 * server state and the extension's run were lost, e.g. by a restart): it is ended as `stopped` with a plain error
 * card in its chat. Runs at server start (the jobs' first tick) and every JOB_STALE_RUNS_MINUTES (60).
 *
 * The candidate list comes from the jobs pool (BYPASSRLS, ids + owners only); each stop runs under RLS as the run's
 * owner. Logs counts only.
 * CORE2-5 A3 (+ D-rev20): only queued and running runs are reaped (REAP_STATUSES); a run that waits for a person
 * (waiting_human, paused, needs_repair, ready_to_submit) waits as long as it takes.
 */
import { and, inArray, lt, runs, type Db, withUser } from "@orchesh/db";
import { appDb } from "../db";
import { appendRunCard, runErrorCard } from "../engine/replay-cards";
import { controlRun, runStatusChanged } from "../runs";
import { hasSocket } from "../ws/gateway";
import { REAP_STATUSES } from "./stale-status";

const STALE_MS = 30 * 60_000;

export async function staleRunsJob(jobs: Db): Promise<string> {
  const cutoff = new Date(Date.now() - STALE_MS);
  const rows = await jobs.select({ id: runs.id, userId: runs.userId, sessionId: runs.sessionId }).from(runs)
    .where(and(inArray(runs.mode, ["training", "replay"]), inArray(runs.status, [...REAP_STATUSES]), lt(runs.updatedAt, cutoff), lt(runs.createdAt, cutoff)));
  let ended = 0;
  for (const r of rows) {
    if (hasSocket(r.id)) continue; // the extension is connected: a long gate or question, not stale
    try {
      const run = await withUser(appDb(), r.userId, async (tx) => {
        const done = await controlRun(tx, { userId: r.userId, actor: "system" }, r.id, "stop");
        await appendRunCard(tx, r.userId, r.sessionId, runErrorCard(r.id,
          "This run was ended: it had no browser connection and no change for 30 minutes (for example after a server restart). Start it again from the order.", "UNKNOWN"));
        return done;
      });
      runStatusChanged(run.id, run.status);
      ended++;
    } catch (e) {
      console.error(`jobs: stale run stop failed: ${e instanceof Error ? e.name : "error"}`);
    }
  }
  return `${ended} stale run(s) ended of ${rows.length} candidate(s)`;
}
