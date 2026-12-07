/**
 * M12 J3 (D-cc2): the server side of the approve gate's [Yes]. Called only from the `approve_click` server action
 * (signed-in user, RLS: only the caller's run): a page script cannot reach it, and the extension clicks only on the
 * frame this sends. Checks: the run runs or waits for the user (not paused, parked or taken over), ITS open gate is this gate id, the gate is SUBMIT (PAYMENT, OTP,
 * CAPTCHA, signing never: mayApprove), and the control to click is known (training: the gate's target; replay: the
 * saved approve step). The frame names the control by role + label and the page fingerprint; the extension clicks
 * only when a fresh look shows the same page and exactly one such SUBMIT control.
 */
import { and, eq, gateEvents, isNull, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
import { mayApprove, mayApproveFree, type ApproveTarget } from "@orchesh/shared";
import { approveRunOk } from "./hands-rules";
import { approveTargetOf } from "./step-saver";
import { baseId, loopIds } from "./repeat";
import { coverNames, grantCover } from "./cover";
import { loopSendOk } from "./extend";
import { recipeDefaults, runRepeatCount } from "./swapin";

type ApproveCheck =
  | { ok: true; frame: { t: "approve_click"; page_sig: string; target: ApproveTarget; pay?: true } }
  | { ok: false; why: "closed" | "unknown" };

/** The open SUBMIT gate `gateId` of `runId` and the control it asks about; `closed` when the question is over. */
export async function approveCheck(tx: Tx, runId: string, gateId: string, o: { cover?: boolean; free?: boolean } = {}): Promise<ApproveCheck> {
  // EXT / D-cc2 (7 Dec): `cover` = the loop card's [Yes, N]: one Yes for the N sends. Granted only at the loop's own first Send
  // (a forged cover on any other gate is ignored: this is then the plain Yes for that gate).
  const all = o.cover === true;
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, skillId: runs.skillId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  // D-rev12 (R4): only while the run runs or waits for the user: never paused (also parked for a side task), taken
  // over, queued, at review or ended.
  if (!r || !approveRunOk(r.status, r.ls.training?.held)) return { ok: false, why: "closed" };
  const [g] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  // D-free: only code's own free-mode approval (`o.free`, never a button) may also approve a PAYMENT gate.
  if (!g || g.id !== gateId || !(o.free ? mayApproveFree(g.kind) : mayApprove(g.kind))) return { ok: false, why: "closed" };
  const pay = o.free === true && g.kind === "PAYMENT" ? { pay: true as const } : {};
  if (r.mode === "training") {
    const tg = r.ls.training?.gate;
    if (r.ls.training?.phase !== "gate" || tg?.kind !== g.kind || !tg.target || !/^[0-9a-f]{16}$/.test(tg.sig)) return { ok: false, why: "unknown" };
    // EXT / D-cc2 (7 Dec): [Yes, N] on the first Send of a declared loop: one Yes covers the N sends (engine/cover.ts).
    const ext = r.ls.training?.extend;
    if (all && ext?.repeat && ext.repeat.count > 1 && loopSendOk(ext, tg.target, 1) && ext.iter === 1) {
      const body = ext.keep?.filter((s) => ext.repeat!.stepIds.includes(s.id)) ?? [];
      await grantCover(tx, runId, { stepId: ext.repeat.stepIds.at(-1)!, count: ext.repeat.count, names: coverNames(body) });
    }
    return { ok: true, frame: { t: "approve_click", page_sig: tg.sig, target: tg.target, ...pay } };
  }
  if (!r.skillId) return { ok: false, why: "unknown" };
  const recipe = (await loadVerifiedSkill(tx, r.skillId)).recipe;
  // EXT: a loop's later iterations are `<id>.r<n>`: the saved step is the recipe's own.
  const step = recipe.steps.find((s) => s.id === g.stepId) ?? recipe.steps.find((s) => !!recipe.repeat && s.id === baseId(g.stepId ?? ""));
  const target = approveTargetOf(step, o.free === true);
  // CORE2-3 (RC-5): a format 4 step names a page id, not a signature: the page the gate opened on (loop_state) is it.
  const sig = step && /^[0-9a-f]{16}$/.test(step.page) ? step.page : r.ls.approveSig;
  if (!step || !target || !sig || !/^[0-9a-f]{16}$/.test(sig)) return { ok: false, why: "unknown" };
  if (all && recipe.repeat && g.stepId === loopIds(recipe).at(-1) && step.gate === "SUBMIT") {
    const n = await runRepeatCount(tx, runId, recipeDefaults(recipe));
    if (n.ok && n.count > 1) {
      await grantCover(tx, runId, { stepId: g.stepId!, count: n.count, names: coverNames(recipe.steps.filter((x) => loopIds(recipe).includes(x.id))) });
    }
  }
  return { ok: true, frame: { t: "approve_click", page_sig: sig, target, ...pay } };
}
