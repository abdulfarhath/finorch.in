/**
 * M12 J7 (FIX_DECISIONS_TAKEN D-cc4): side tasks. While a run of the chat is open and the user asks for a different
 * task, the brain calls `start`: code parks the open run (the existing pause, audit reason "side task"), remembers it
 * in `chat_task_state.parked_run_id` (one per chat) and starts the new run in the same chat and work session. When the
 * side run ends (lib/task-end.ts), the chat gets "Back to <goal>?" with [resume] (the existing `run_retry` action on
 * the parked run: a paused run resumes and the extension reconnects it; app/(app)/chat/actions.ts unparks it).
 * One active run per chat stays true: the parked run is paused. Runs in the caller's RLS tx. Ids and words only.
 */
import { scanPii } from "@orchesh/ai-proxy";
import { chatTaskState, chatTaskStateOf, eq, isTerminal, runs, setParkedRun, type Tx } from "@orchesh/db";
import type { RunStatus } from "@orchesh/shared";
import { auditAs } from "../audit";
import { hintHasSecret } from "../engine/hints";
import { runName } from "../list-format";
import { appendCard } from "../orchestrator-chat";
import { controlRun } from "../runs";

export const SIDE_TASK = "side task";

/** The chat's parked run while it can still go on (not ended), or null. */
export async function parkedRunOf(tx: Tx, chatId: string): Promise<{ id: string; goal: string | null; status: RunStatus } | null> {
  const t = await chatTaskStateOf(tx, chatId);
  if (!t?.parkedRunId) return null;
  const [r] = await tx.select({ id: runs.id, goal: runs.goal, status: runs.status }).from(runs).where(eq(runs.id, t.parkedRunId)).limit(1);
  return r && !isTerminal(r.status) ? r : null;
}

/**
 * Parks the chat's open run: paused (a run already paused stays so), marked as the chat's parked run. A savepoint, so
 * a refused move keeps the caller's tx. Returns the paused run (the caller tells the listeners after commit).
 */
export async function parkRun(tx: Tx, who: { userId: string; actor: string }, chatId: string, runId: string): Promise<{ id: string; status: RunStatus }> {
  return tx.transaction(async (sp) => {
    const [r] = await sp.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    const run = r?.status === "paused" ? { id: runId, status: r.status } : await controlRun(sp, who, runId, "pause");
    await auditAs(sp, who, "run.park", runId, SIDE_TASK);
    await setParkedRun(sp, chatId, runId);
    return { id: run.id, status: run.status };
  });
}

/** "Back to “GST registration”?" (the run's own goal words, cut short by runName; checked again: PII / secret -> "your task"). */
export const backToWords = (goal: string | null) =>
  !goal || scanPii([goal]).length || hintHasSecret(goal) ? "Back to your task?" : `Back to ${runName({ goal })}?`;

/**
 * The side run `sideRunId` ended: if its chat has a parked run that can still go on, one code line with [resume]
 * (run_retry on the parked run). A parked run that ended meanwhile is forgotten.
 */
export async function backToParked(tx: Tx, userId: string, sideRunId: string): Promise<void> {
  // A savepoint that never throws: the run's end (markTaskDone) must commit even if this line fails.
  await tx.transaction((sp) => backToParkedIn(sp, userId, sideRunId))
    .catch((e: unknown) => console.error(`park: back-to line for run ${sideRunId} failed: ${e instanceof Error ? e.name : typeof e}`));
}

async function backToParkedIn(tx: Tx, userId: string, sideRunId: string): Promise<void> {
  const [t] = await tx.select({ chatId: chatTaskState.chatId }).from(chatTaskState).where(eq(chatTaskState.runId, sideRunId)).limit(1);
  if (!t) return;
  const task = await chatTaskStateOf(tx, t.chatId);
  if (!task?.parkedRunId || task.parkedRunId === sideRunId) return;
  const parked = await parkedRunOf(tx, t.chatId);
  if (!parked) {
    await setParkedRun(tx, t.chatId, null);
    return;
  }
  await appendCard(tx, userId, "assistant", {
    t: "text", v: 1,
    data: { markdown: backToWords(parked.goal), buttons: [{ label: "resume", action: { type: "run_retry", runId: parked.id } }] },
  }, { chatId: t.chatId, by: "code" });
}
