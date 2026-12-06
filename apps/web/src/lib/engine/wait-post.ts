/**
 * CORE2-4 (SPEC-5 §5.3, D-rev19b): the postcondition of the wait a run is in, for the controller's `check_wait`.
 * [done], the panel's continue and a typed "its done" at a login / OTP / payment / Send wait close the gate only when
 * this holds: the page shows what the wait was for (the gate is gone; the message is in the chat and the box empty;
 * a result page or a receipt). Code compares by hash (R2): no value is read, logged or sent to a model here, and the
 * reason names templates and roles only.
 *
 * `checkWaitPostcondition(runId)`: the run's open wait (gate_events, or a learning run's Send gate at the field
 * review), its postcondition, and fresh looks at the run's tab; `judgeWait` (wait-judge.ts) polls at 0, 100, 250,
 * 500, 1000 … ms (≤ 5 s). Call it outside a transaction that locks the run (the looks need the engine's own writes).
 *
 * `unknown` = no live page here (the run's socket is in another process, or no wait is open): the caller keeps the
 * old path (close the gate; the engine checks the page after it: training `afterGate` / `gateChecked`, replay
 * `gatePost`).
 */
import { and, eq, gateEvents, isNull, runs, withUser, type TrainingLoopState } from "@orchesh/db";
import { checkPost } from "@orchesh/resolver";
import type { RecipePage } from "@orchesh/shared";
import type { Snapshot } from "@orchesh/snapshot";
import { appDb } from "../db";
import { replayHeld } from "./loop";
import { gateStepPost, paramHashes } from "./replay-v4";
import { trainingGatePost, trainingHeld } from "./training";
import { judgeWait, type WaitCheck, type WaitJudge } from "./wait-judge";

export type { WaitCheck };

/**
 * CORE2-4 hook for the controller (`check_wait`): does the run's open wait show done on the page? Call it before the
 * gate is closed; `fail` = keep the wait and say what is missing (the reason); `pass` / `unknown` = close as before.
 */
// shortcut: only runs live in this process are checked (else unknown) — upgrade: an RPC to the run socket's owner (SHORTCUTS 286)
export async function checkWaitPostcondition(runId: string): Promise<WaitCheck> {
  const tr = trainingHeld(runId);
  const rp = tr ? undefined : replayHeld(runId);
  const held = tr ?? rp;
  if (!held) return { state: "unknown", reason: "the run is not live here" };
  const judge = await withUser(appDb(), held.userId, async (t): Promise<WaitJudge | undefined> => {
    const [run] = await t.select({ mode: runs.mode, ls: runs.loopState }).from(runs).where(eq(runs.id, runId));
    const [open] = await t.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
      .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
    if (!run) return undefined;
    if (tr) {
      const ls = run.ls as { training?: TrainingLoopState } | null;
      const t0 = ls?.training;
      // A learning run's Send / Submit at the field review has its gate in loop_state (no gate row open yet).
      const kind = open?.kind ?? t0?.gate?.kind;
      if (!t0 || !kind) return undefined;
      const post = trainingGatePost(t0, kind);
      const sig = t0.gate?.sig;
      // Submit: a new page is proof enough (as gateChecked).
      const moved = post?.kind === "submit" && sig ? (s: Snapshot) => s.page_sig !== sig : undefined;
      return { post, page: tr.page, look: tr.look, hashes: await paramHashes(t, runId, []), ...(moved ? { moved } : {}) };
    }
    if (!open) return undefined;
    const step = rp!.step(open.stepId);
    if (!rp!.params || !step) return undefined; // format 3: no postcondition stored
    const post = gateStepPost(step);
    const pages = rp!.pages;
    // Submit: off the step's own recipe page is a new page (as the replay's gatePost).
    const moved = post?.kind === "submit" && pages?.[step.page] ? (s: Snapshot) => !pageHolds(pages, step.page, rp!.page().host, s) : undefined;
    return { post, page: rp!.page, look: rp!.look, hashes: await paramHashes(t, runId, rp!.params), ...(pages ? { pages } : {}), ...(moved ? { moved } : {}) };
  });
  if (!judge) return { state: "unknown", reason: "no wait is open" };
  return judgeWait(judge);
}

/** A format 4 recipe page fits the snapshot (URL pattern + landmarks). */
function pageHolds(pages: Readonly<Record<string, RecipePage>>, id: string, host: string | undefined, snap: Snapshot): boolean {
  return checkPost({ kind: "click", page: id }, { snap, ...(host ? { host } : {}), hashes: () => undefined, pages }).pass;
}
