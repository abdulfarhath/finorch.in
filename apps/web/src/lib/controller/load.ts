/**
 * CORE2-2 (SPEC-5 §6.1, D-core2-2b): the controller's facts of one chat, read in the caller's RLS transaction. The
 * state is derived from these on every read (state.ts deriveState), never stored. Value-blind: run status, mode, phase,
 * the open gate's id and kind, and flags only.
 */
import { and, chatAgentSkill, chatTaskStateOf, eq, gateEvents, isNull, isTerminal, messages, runs, sql, type Tx } from "@orchesh/db";
import { pageHasSecret } from "../engine/hints";
import type { ControllerFacts, PauseReason } from "./state";

/** The training loop's last page of a run (engine/training.ts keeps live runs in this globalThis map, same process). */
const liveSnap = (runId: string) =>
  (globalThis as unknown as { orcheshTraining?: Map<string, { snap?: { els: readonly { secret?: boolean }[] } }> }).orcheshTraining?.get(runId)?.snap;

/** D-rev34: the open SUBMIT gate's button label (interface text, one line, 40 chars), from a training target or a replay's approve step. */
export function labelOf(raw: string | undefined): { label?: string } {
  const l = raw?.replace(/\s+/g, " ").trim().slice(0, 40);
  return l ? { label: l } : {};
}

/** The reason of a paused run (A1). A side task park is the chat's parked run; a take-over is `held`. */
function pauseReasonOf(status: string, parked: boolean, held: string | undefined): PauseReason | null {
  if (status !== "paused") return null;
  if (parked) return "side_task";
  return held === "take_over" ? "take_over" : "user";
}

/**
 * The facts of `chatId`. `startAsk`: the caller knows a start of this chat waits for the user with no run yet (the
 * site question, a held start); that state lives in the chat server's memory, not in the DB.
 */
export async function loadControllerFacts(tx: Tx, chatId: string, o: { startAsk?: boolean } = {}): Promise<ControllerFacts> {
  const task = await chatTaskStateOf(tx, chatId);
  const chatSkill = !!(await chatAgentSkill(tx, chatId))?.subagentId;
  const runId = task?.runId ?? null;
  const [r] = runId ? await tx.select({ id: runs.id, status: runs.status, mode: runs.mode, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1) : [];
  let parkedRunId: string | null = null;
  if (task?.parkedRunId && task.parkedRunId !== r?.id) {
    const [p] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, task.parkedRunId)).limit(1);
    if (p && !isTerminal(p.status)) parkedRunId = task.parkedRunId;
  }
  // D-fixg: an extend card with its buttons still showing (not closed by a press or a started run).
  const [ext] = await tx.select({ id: messages.id }).from(messages)
    .where(and(eq(messages.chatId, chatId), sql`${messages.card}->'data'->'extend' is not null and ${messages.card}->'data'->'extend'->'closed' is null`)).limit(1);
  const base = { parkedRunId, ...(o.startAsk ? { startAsk: true } : {}), ...(chatSkill ? { chatSkill } : {}), ...(ext ? { extendOpen: true } : {}) };
  if (!r) return { run: null, ...base };
  const [g] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents)
    .where(and(eq(gateEvents.runId, r.id), isNull(gateEvents.closedAt))).limit(1);
  const tr = r.ls.training;
  const open = !isTerminal(r.status);
  const pauseReason = pauseReasonOf(r.status, task?.parkedRunId === r.id, tr?.held);
  return {
    run: {
      id: r.id, status: r.status, mode: r.mode,
      ...(tr?.phase ? { phase: tr.phase } : {}),
      // D-rev34: the label of a training gate's target, or (replay) the saved approve step's, kept on the run row.
      openGate: g ? { ...g, ...(g.kind === "SUBMIT" ? labelOf(tr?.gate?.target?.label ?? r.ls.approveLabel) : {}) } : null,
      ...(tr?.stuck?.load ? { stuckLoad: true } : {}),
      ...(pauseReason ? { pauseReason } : {}),
      ...(open && pageHasSecret(liveSnap(r.id)) ? { secretField: true } : {}),
    },
    ...base,
  };
}
