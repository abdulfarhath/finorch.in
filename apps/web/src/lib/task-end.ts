/**
 * M3 D1: a run that ends (done, failed, stopped) marks its chat's task done in `chat_task_state`; the follow-up window
 * (lib/chat-turn.ts FOLLOW_UP_MS) starts then. One status listener per process, like engine/training.ts. The run's
 * owner is read once on the jobs pool (the A-36 pattern); the write runs under RLS as that owner. Ids and a host only.
 *
 * M5 D5 / D2: at the end (and when the run waits for the user) `runs.outcome` gets one line from the step intents
 * (lib/memory outcomeLine: never a value); at the end that line is added to the chat's rolling summary (rollSummary).
 */
import {
  and, asc, eq, gateEvents, isNull, isTerminal, loadVerifiedSkill, markTaskDone, putTaskSummary, runs, runSteps, sql, taskSummaryOfRun, withUser,
  type RunLoopState, type Tx,
} from "@orchesh/db";
import type { RunStatus } from "@orchesh/shared";
import { appDb, dbFor } from "./db";
import { later } from "./later";
import { gateWords, memoryRefused, outcomeLine, rollSummary } from "./memory/memory";
import { valueCheck } from "./memory/server";
import { backToParked } from "./brain/park";
import { onRunStatus } from "./runs";
import { forgetSecrets } from "./sessions";
import { secretsToForget } from "./engine/hands-rules";
import { CHECK_FAILED } from "./engine/check-rules";

/** Statuses that get an outcome line: the end, and a run that waits for the user. */
const OUTCOME_AT = new Set<string>(["done", "failed", "stopped", "waiting_human", "ready_to_submit", "needs_repair"]);

/** Step intents of a run, in order: training = its saved steps; replay = the recipe intents of the steps that passed. */
async function runIntents(tx: Tx, run: { id: string; skillId: string | null; ls: RunLoopState }): Promise<string[]> {
  if (run.ls.training) return run.ls.training.steps.map((s) => s.intent);
  if (!run.skillId) return [];
  const rows = await tx.select({ stepId: runSteps.stepId, ok: runSteps.ok }).from(runSteps).where(eq(runSteps.runId, run.id))
    .orderBy(sql`${runSteps.position} asc nulls last`, asc(runSteps.createdAt));
  let names = new Map<string, string>();
  try {
    names = new Map((await loadVerifiedSkill(tx, run.skillId)).recipe.steps.map((s) => [s.id, s.intent]));
  } catch {
    // A skill that fails its check names no step: the line says only how the run ended.
  }
  return rows.filter((r) => r.ok).flatMap((r) => names.get(r.stepId) ?? []);
}

/** What the run waits for: the open R4 gate, else a training run's stuck step. */
async function waitingFor(tx: Tx, run: { id: string; ls: RunLoopState }): Promise<string | undefined> {
  const [g] = await tx.select({ kind: gateEvents.kind }).from(gateEvents).where(and(eq(gateEvents.runId, run.id), isNull(gateEvents.closedAt))).limit(1);
  if (g) return gateWords(g.kind);
  const stuck = run.ls.training?.stuck?.intent;
  return stuck && !memoryRefused(stuck) ? `do the step "${stuck.slice(0, 60)}"` : undefined;
}

async function taskEnded(runId: string, status: RunStatus = "done"): Promise<void> {
  const [r] = await dbFor("JOBS_DATABASE_URL").select({ userId: runs.userId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) return;
  await withUser(appDb(), r.userId, async (tx) => {
    const ended = isTerminal(status);
    if (OUTCOME_AT.has(status)) {
      const [run] = await tx.select({ id: runs.id, skillId: runs.skillId, ls: runs.loopState, outcome: runs.outcome }).from(runs).where(eq(runs.id, runId)).limit(1);
      if (run) {
        // Lane rules (#10): a failed check wrote its own outcome ("Check failed: ..."); it stays.
        const line = status === "failed" && run.outcome?.startsWith(CHECK_FAILED) ? run.outcome : run.ls.ruleEnd?.outcome ?? outcomeLine({
          intents: await runIntents(tx, run), status, waitingFor: status === "waiting_human" ? await waitingFor(tx, run) : undefined, isValue: await valueCheck(tx),
        });
        await tx.update(runs).set({ outcome: line }).where(eq(runs.id, runId));
        const t = ended ? await taskSummaryOfRun(tx, runId) : null;
        if (t) await putTaskSummary(tx, t.chatId, rollSummary(t.summary, line));
      }
    }
    if (ended) await backToParked(tx, r.userId, runId); // M12 J7: a side task ended: "Back to <goal>?" [resume]
    if (ended) await markTaskDone(tx, runId, r.ls.site ?? null);
    // M12 J4 (D-cc1, D-rev12): every password asked for or given in this run is cleared now. CORE2-1: a kept one was
    // saved to the profile too ("save for next time"), so the run's copy goes as well.
    const drop = secretsToForget(r.ls.training);
    const runCopies = [...new Set([...drop, ...(r.ls.training?.keepSecrets ?? [])])];
    if (ended && runCopies.length) {
      await forgetSecrets(tx, { id: r.userId }, runId, runCopies); // CORE2-1: the run's own value (a kept one is in the profile)
    }
  });
}

const hooked = globalThis as unknown as { orcheshTaskEndHooked?: boolean };
if (!hooked.orcheshTaskEndHooked) {
  hooked.orcheshTaskEndHooked = true;
  onRunStatus((runId, status) => {
    if (!isTerminal(status) && !OUTCOME_AT.has(status)) return;
    later("task end", () => taskEnded(runId, status).catch((e: unknown) => console.error(`task state: end failed for run ${runId}:`, e instanceof Error ? e.name : "error")));
  });
}
