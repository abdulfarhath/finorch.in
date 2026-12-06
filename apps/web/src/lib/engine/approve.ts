/**
 * M12 J3 (D-cc2): the server side of the approve gate's [Yes]. Called only from the `approve_click` server action
 * (signed-in user, RLS: only the caller's run): a page script cannot reach it, and the extension clicks only on the
 * frame this sends. Checks: the run runs or waits for the user (not paused, parked or taken over), ITS open gate is this gate id, the gate is SUBMIT (PAYMENT, OTP,
 * CAPTCHA, signing never: mayApprove), and the control to click is known (training: the gate's target; replay: the
 * saved approve step). The frame names the control by role + label and the page fingerprint; the extension clicks
 * only when a fresh look shows the same page and exactly one such SUBMIT control.
 */
import { and, eq, gateEvents, isNull, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
import { mayApprove, type ApproveTarget } from "@orchesh/shared";
import { approveRunOk } from "./hands-rules";
import { approveTargetOf } from "./step-saver";

type ApproveCheck =
  | { ok: true; frame: { t: "approve_click"; page_sig: string; target: ApproveTarget } }
  | { ok: false; why: "closed" | "unknown" };

/** The open SUBMIT gate `gateId` of `runId` and the control it asks about; `closed` when the question is over. */
export async function approveCheck(tx: Tx, runId: string, gateId: string): Promise<ApproveCheck> {
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, skillId: runs.skillId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  // D-rev12 (R4): only while the run runs or waits for the user: never paused (also parked for a side task), taken
  // over, queued, at review or ended.
  if (!r || !approveRunOk(r.status, r.ls.training?.held)) return { ok: false, why: "closed" };
  const [g] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  if (!g || g.id !== gateId || !mayApprove(g.kind)) return { ok: false, why: "closed" };
  if (r.mode === "training") {
    const tg = r.ls.training?.gate;
    if (r.ls.training?.phase !== "gate" || tg?.kind !== g.kind || !tg.target || !/^[0-9a-f]{16}$/.test(tg.sig)) return { ok: false, why: "unknown" };
    return { ok: true, frame: { t: "approve_click", page_sig: tg.sig, target: tg.target } };
  }
  if (!r.skillId) return { ok: false, why: "unknown" };
  const step = (await loadVerifiedSkill(tx, r.skillId)).recipe.steps.find((s) => s.id === g.stepId);
  const target = approveTargetOf(step);
  // CORE2-3 (RC-5): a format 4 step names a page id, not a signature: the page the gate opened on (loop_state) is it.
  const sig = step && /^[0-9a-f]{16}$/.test(step.page) ? step.page : r.ls.approveSig;
  if (!step || !target || !sig || !/^[0-9a-f]{16}$/.test(sig)) return { ok: false, why: "unknown" };
  return { ok: true, frame: { t: "approve_click", page_sig: sig, target } };
}
