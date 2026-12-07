/**
 * D-rev20 (review 1 + 2): a run that lost its browser (another chat's run took it, or the socket dropped and stayed
 * closed) or its pinned tab waits for the user: waiting_human with gate SETUP (A1, gate_events.kind is text), and a
 * your-turn card in the run's own chat says why (socket-gone.ts holdLine). The reconnect of the run (its chat sent
 * its `start` again) closes the SETUP gate and the run goes on. Rules: ./socket-gone.ts. CORE2-5 phase 2: the hold's
 * gate is marked (holdStep); when the hands-run ends, the oldest run waiting for the browser is told (the queue).
 */
import { and, closeGate, eq, gateEvents, inArray, isNull, isTerminal, openGate, runs, users, withUser } from "@orchesh/db";
import { appDb } from "../db";
import { runStatusChanged } from "../runs";
import { appendRunCard, sameTurnCard } from "../engine/replay-cards";
import { BROWSER_FREE_LINE, holdLine, holdStep, holdsOnLoss, isHoldGate, lateStep, nextInQueue, TOLD_TURN_MS, toldStep, type HoldWhy } from "./socket-gone";

const SETUP = "SETUP" as const;

/**
 * Holds the run for its browser or tab. No-op when the run does not wait on loss (socket-gone.ts holdsOnLoss).
 * Returns "ended" when the run is over (its browser is free: the caller tells the queue, CORE2-5 phase 2).
 */
export async function holdRun(userId: string, runId: string, why: HoldWhy): Promise<"held" | "ended" | null> {
  const held = await withUser(appDb(), userId, async (tx) => {
    const [r] = await tx.select({ status: runs.status, ls: runs.loopState, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).for("update");
    if (!r || isTerminal(r.status)) return "ended" as const;
    if (!holdsOnLoss(r.status, r.ls?.training?.phase)) {
      if (why !== "outdated" || r.status === "waiting_human") return null;
      // A4: a queued run has no gate to hold, but the owner is still told why nothing starts: once per cause (the
      // outdated extension's socket reconnects on every tick; the same verdict must not pile up cards).
      if (await sameTurnCard(tx, runId, [holdLine(why)])) return null;
      await appendRunCard(tx, userId, r.sessionId, {
        t: "your_turn", v: 1, data: { runId, stepNo: 0, kind: "OTHER", instructions: [holdLine(why)] },
      }, runId);
      return null;
    }
    const [open] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    if (open?.kind === SETUP) {
      // Held already: one card only. But an out-of-date extension is the real cause over a "waiting for the browser"
      // or tab hold: that hold is re-marked and the owner is told (once: the marker is the memory).
      if (why !== "outdated" || !isHoldGate(open.kind, open.stepId) || open.stepId === holdStep(why)) return null;
      await tx.update(gateEvents).set({ stepId: holdStep(why) }).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
      await appendRunCard(tx, userId, r.sessionId, {
        t: "your_turn", v: 1, data: { runId, stepNo: 0, kind: "OTHER", instructions: [holdLine(why)] },
      }, runId);
      return null;
    }
    await openGate(tx, runId, { kind: SETUP, stepId: holdStep(why) }); // marked: only this hold ends on reconnect
    await appendRunCard(tx, userId, r.sessionId, {
      t: "your_turn", v: 1, data: { runId, stepNo: 0, kind: "OTHER", instructions: [holdLine(why)], ...(why === "tab" ? { useTab: true as const } : {}) },
    }, runId);
    return "held" as const;
  });
  if (held === "held") runStatusChanged(runId, "waiting_human");
  return held;
}

/**
 * CORE2-5 phase 2 (A2, the browser queue), D-rev21: the browser is free (the caller checked no run of the user has a
 * socket). The user's row is locked so two callers never tell a run twice. The next waiting run (socket-gone.ts
 * nextInQueue: paused runs passed over; a told run keeps its turn TOLD_TURN_MS, then loses it) gets one line in its
 * own chat and its gate is marked told with the time. A told run is checked again when its turn ends.
 */
export async function tellNextInQueue(userId: string): Promise<void> {
  const base = holdStep("browser");
  const told = await withUser(appDb(), userId, async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update"); // one queue per user
    const open = await tx.select({ runId: gateEvents.runId, stepId: gateEvents.stepId, openedAt: gateEvents.openedAt, status: runs.status })
      .from(gateEvents).innerJoin(runs, eq(runs.id, gateEvents.runId))
      .where(and(eq(gateEvents.kind, SETUP), isNull(gateEvents.closedAt)));
    const now = Date.now();
    const { tell, late } = nextInQueue(open, now);
    if (late.length) {
      await tx.update(gateEvents).set({ stepId: lateStep(base) })
        .where(and(inArray(gateEvents.runId, late), isNull(gateEvents.closedAt)));
    }
    if (!tell) return null;
    const [r] = await tx.select({ sessionId: runs.sessionId }).from(runs).where(eq(runs.id, tell));
    if (!r) return null;
    await tx.update(gateEvents).set({ stepId: toldStep(base, now) })
      .where(and(eq(gateEvents.runId, tell), isNull(gateEvents.closedAt)));
    await appendRunCard(tx, userId, r.sessionId, {
      t: "your_turn", v: 1, data: { runId: tell, stepNo: 0, kind: "OTHER", instructions: [BROWSER_FREE_LINE] },
    }, tell);
    return tell;
  });
  // The told run's turn ends after TOLD_TURN_MS: look again then (it took the browser, or the next one is told).
  // A plain timer, not `later` (a 10-minute wait is not pending work the bench waits for).
  if (told) setTimeout(() => void tellNextInQueue(userId).catch(() => undefined), TOLD_TURN_MS).unref?.();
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
