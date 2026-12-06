/**
 * D-rev20 (review 1 + 2): a run that lost its browser (another chat's run took it, or the socket dropped and stayed
 * closed) or its pinned tab waits for the user: waiting_human with gate SETUP (A1, gate_events.kind is text), and a
 * your-turn card in the run's own chat says why (socket-gone.ts holdLine). The reconnect of the run (its chat sent
 * its `start` again) closes the SETUP gate and the run goes on. Rules: ./socket-gone.ts.
 */
import { and, closeGate, eq, gateEvents, isNull, isTerminal, openGate, runs, withUser } from "@orchesh/db";
import { appDb } from "../db";
import { runStatusChanged } from "../runs";
import { appendRunCard } from "../engine/replay-cards";
import { holdLine, holdsOnLoss, type HoldWhy } from "./socket-gone";

const SETUP = "SETUP" as const;

/** Holds the run for its browser or tab. No-op when the run does not wait on loss (socket-gone.ts holdsOnLoss). */
export async function holdRun(userId: string, runId: string, why: HoldWhy): Promise<void> {
  const held = await withUser(appDb(), userId, async (tx) => {
    const [r] = await tx.select({ status: runs.status, ls: runs.loopState, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).for("update");
    if (!r || isTerminal(r.status) || !holdsOnLoss(r.status, r.ls?.training?.phase)) return null;
    const [open] = await tx.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    if (open?.kind === SETUP) return null; // held already: one card only
    await openGate(tx, runId, { kind: SETUP });
    await appendRunCard(tx, userId, r.sessionId, {
      t: "your_turn", v: 1, data: { runId, stepNo: 0, kind: "OTHER", instructions: [holdLine(why)] },
    }, runId);
    return true;
  });
  if (held) runStatusChanged(runId, "waiting_human");
}

/** The run's socket is back: a SETUP hold ends (the gate closes; a waiting run goes on). */
export async function resumeFromHold(userId: string, runId: string): Promise<void> {
  const run = await withUser(appDb(), userId, async (tx) => {
    const [open] = await tx.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    return open?.kind === SETUP ? closeGate(tx, runId) : null;
  });
  if (run) runStatusChanged(run.id, run.status);
}
