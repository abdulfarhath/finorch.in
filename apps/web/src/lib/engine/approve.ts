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
import { baseId, loopIds } from "./repeat";
import { coverNames, grantCover } from "./cover";
import { loopSendOk } from "./extend";
import { recipeDefaults, runRepeatCount } from "./swapin";
import { govOrUnknownHosts } from "../gov";

export type ApproveCheck =
  | { ok: true; frame: { t: "approve_click"; page_sig: string; target: ApproveTarget; login?: true } }
  | { ok: false; why: "closed" | "unknown" | "changed" };

/** The open SUBMIT gate `gateId` of `runId` and the control it asks about; `closed` when the question is over. */
export async function approveCheck(tx: Tx, runId: string, gateId: string, o: { cover?: boolean; login?: boolean; pageSig?: string } = {}): Promise<ApproveCheck> {
  return bindPage(await approveCheckOf(tx, runId, gateId, o), o.pageSig);
}

/**
 * Panel spec 3: the approval card's press is bound to its gate AND the page it was made for. Another page (the gate moved on):
 * nothing is clicked; the run shows a new card for the page as it is now. Without a card's page (the panel's [Yes]): as before.
 */
export function bindPage(c: ApproveCheck, pageSig: string | undefined): ApproveCheck {
  if (c.ok && pageSig !== undefined && !c.frame.login && c.frame.page_sig !== pageSig) return { ok: false, why: "changed" };
  return c;
}

async function approveCheckOf(tx: Tx, runId: string, gateId: string, o: { cover?: boolean; login?: boolean }): Promise<ApproveCheck> {
  // EXT / D-cc2 (7 Dec): `cover` = the loop card's [Yes, N]: one Yes for the N sends. Granted only at the loop's own first Send
  // (a forged cover on any other gate is ignored: this is then the plain Yes for that gate).
  const all = o.cover === true;
  const [r] = await tx.select({ status: runs.status, mode: runs.mode, skillId: runs.skillId, ls: runs.loopState }).from(runs).where(eq(runs.id, runId)).limit(1);
  // D-rev12 (R4): only while the run runs or waits for the user: never paused (also parked for a side task), taken
  // over, queued, at review or ended.
  if (!r || !approveRunOk(r.status, r.ls.training?.held)) return { ok: false, why: "closed" };
  const [g] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
  // D-stop (login by code): `login` = code's own Login press after it filled the saved password; only then is a LOGIN gate approved.
  const login = o.login === true && g?.kind === "LOGIN";
  if (!g || g.id !== gateId || !mayApprove(g.kind, { login })) return { ok: false, why: "closed" }; // D-free (8 Dec): a PAYMENT gate is never approved, by button or by code
  if (login) {
    // Training: the gate's own flag, its target (findLoginControl's button) and the password filled on this page. Replay: the press
    // the loop recorded for this very gate (loop.ts loginPress).
    if (r.mode === "training") {
      const tg = r.ls.training?.gate;
      if (r.ls.training?.phase !== "gate" || tg?.kind !== "LOGIN" || tg.login !== true || tg.filled !== "ok" || !tg.target || !/^[0-9a-f]{16}$/.test(tg.sig)) return { ok: false, why: "unknown" };
      return { ok: true, frame: { t: "approve_click", page_sig: tg.sig, target: tg.target, login: true } };
    }
    const lp = r.ls.loginPress;
    if (!lp || lp.gateId !== g.id || !/^[0-9a-f]{16}$/.test(lp.sig)) return { ok: false, why: "unknown" };
    return { ok: true, frame: { t: "approve_click", page_sig: lp.sig, target: lp.target, login: true } };
  }
  if (r.mode === "training") {
    const tg = r.ls.training?.gate;
    if (r.ls.training?.phase !== "gate" || tg?.kind !== g.kind || !tg.target || !/^[0-9a-f]{16}$/.test(tg.sig)) return { ok: false, why: "unknown" };
    // EXT / D-cc2 (7 Dec): [Yes, N] on the first Send of a declared loop: one Yes covers the N sends (engine/cover.ts).
    const ext = r.ls.training?.extend;
    // D-integ-review1 (L4): never on a government portal (or with no host known): each government Submit is asked on its own.
    // D-integ-review2 (LOW-3): the gate page's live host counts too, not only the hosts the run recorded.
    if (all && !govOrUnknownHosts([tg.host, ...(r.ls.training?.domains ?? [])]) && ext?.repeat && ext.repeat.count > 1 && loopSendOk(ext, tg.target, 1) && ext.iter === 1) {
      const body = ext.keep?.filter((s) => ext.repeat!.stepIds.includes(s.id)) ?? [];
      await grantCover(tx, runId, { stepId: ext.repeat.stepIds.at(-1)!, count: ext.repeat.count, names: coverNames(body) });
    }
    return { ok: true, frame: { t: "approve_click", page_sig: tg.sig, target: tg.target } };
  }
  if (!r.skillId) return { ok: false, why: "unknown" };
  const recipe = (await loadVerifiedSkill(tx, r.skillId)).recipe;
  // EXT: a loop's later iterations are `<id>.r<n>`: the saved step is the recipe's own.
  const step = recipe.steps.find((s) => s.id === g.stepId) ?? recipe.steps.find((s) => !!recipe.repeat && s.id === baseId(g.stepId ?? ""));
  const target = approveTargetOf(step);
  // CORE2-3 (RC-5): a format 4 step names a page id, not a signature: the page the gate opened on (loop_state) is it.
  const sig = step && /^[0-9a-f]{16}$/.test(step.page) ? step.page : r.ls.approveSig;
  if (!step || !target || !sig || !/^[0-9a-f]{16}$/.test(sig)) return { ok: false, why: "unknown" };
  if (all && !govOrUnknownHosts(recipe.domains) && recipe.repeat && g.stepId === loopIds(recipe).at(-1) && step.gate === "SUBMIT") {
    const n = await runRepeatCount(tx, runId, recipeDefaults(recipe));
    if (n.ok && n.count > 1) {
      await grantCover(tx, runId, { stepId: g.stepId!, count: n.count, names: coverNames(recipe.steps.filter((x) => loopIds(recipe).includes(x.id))) });
    }
  }
  return { ok: true, frame: { t: "approve_click", page_sig: sig, target } };
}
