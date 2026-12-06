/**
 * D-rev20 (review 1 + 2): a run that lost its browser (another chat's run took it, or the socket dropped and stayed
 * closed) or its pinned tab waits for the user: waiting_human with gate SETUP (A1, gate_events.kind is text), and a
 * your-turn card in the run's own chat says why (socket-gone.ts holdLine). The reconnect of the run (its chat sent
 * its `start` again) closes the SETUP gate and the run goes on. Rules: ./socket-gone.ts. CORE2-5 phase 2: the hold's
 * gate is marked (holdStep); when the hands-run ends, the oldest run waiting for the browser is told (the queue).
 */
import { and, closeGate, eq, gateEvents, inArray, isNull, isTerminal, openGate, runs, withUser } from "@orchesh/db";
import { appDb } from "../db";
import { runStatusChanged } from "../runs";
import { appendRunCard } from "../engine/replay-cards";
import { BROWSER_FREE_LINE, holdLine, holdStep, holdsOnLoss, isHoldGate, nextInQueue, toldStep, type HoldWhy } from "./socket-gone";

const SETUP = "SETUP" as const;

/**
 * Holds the run for its browser or tab. No-op when the run does not wait on loss (socket-gone.ts holdsOnLoss).
 * Returns "ended" when the run is over (its browser is free: the caller tells the queue, CORE2-5 phase 2).
 */
export async function holdRun(userId: string, runId: string, why: HoldWhy): Promise<"held" | "ended" | null> {
  const held = await withUser(appDb(), userId, async (tx) => {
    const [r] = await tx.select({ status: runs.status, ls: runs.loopState, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).for("update");
    if (!r || isTerminal(r.status)) return "ended" as const;
    if (!holdsOnLoss(r.status, r.ls?.training?.phase)) return null;
    const [open] = await tx.select({ kind: gateEvents.kind }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    if (open?.kind === SETUP) return null; // held already: one card only
    await openGate(tx, runId, { kind: SETUP, stepId: holdStep(why) }); // marked: only this hold ends on reconnect
    await appendRunCard(tx, userId, r.sessionId, {
      t: "your_turn", v: 1, data: { runId, stepNo: 0, kind: "OTHER", instructions: [holdLine(why)], useTab: true },
    }, runId);
    return "held" as const;
  });
  if (held === "held") runStatusChanged(runId, "waiting_human");
  return held;
}

/**
 * CORE2-5 phase 2 (A2, the browser queue): the hands-run ended, so the browser is free. The oldest run of the user
 * that waits for the browser gets one line in its chat; its gate is marked told (one told run at a time).
 */
export async function tellNextInQueue(userId: string): Promise<void> {
  await withUser(appDb(), userId, async (tx) => {
    const open = await tx.select({ runId: gateEvents.runId, stepId: gateEvents.stepId, openedAt: gateEvents.openedAt, id: gateEvents.id })
      .from(gateEvents).where(and(eq(gateEvents.kind, SETUP), isNull(gateEvents.closedAt)));
    const next = nextInQueue(open);
    if (!next) return;
    const [r] = await tx.select({ sessionId: runs.sessionId, status: runs.status }).from(runs)
      .where(and(eq(runs.id, next), inArray(runs.status, ["waiting_human"])));
    if (!r) return;
    await tx.update(gateEvents).set({ stepId: toldStep(holdStep("browser")) })
      .where(and(eq(gateEvents.runId, next), isNull(gateEvents.closedAt)));
    await appendRunCard(tx, userId, r.sessionId, {
      t: "your_turn", v: 1, data: { runId: next, stepNo: 0, kind: "OTHER", instructions: [BROWSER_FREE_LINE] },
    }, next);
  });
}

/** The run's socket is back: a SETUP hold ends (the gate closes; a waiting run goes on). */
export async function resumeFromHold(userId: string, runId: string): Promise<void> {
  const run = await withUser(appDb(), userId, async (tx) => {
    const [open] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    // CORE2-5 phase 2: only a browser/tab hold ends here; an A1 SETUP wait (token cap, site rule) waits for continue.
    return isHoldGate(open?.kind, open?.stepId) ? closeGate(tx, runId) : null;
  });
  if (run) runStatusChanged(run.id, run.status);
}
