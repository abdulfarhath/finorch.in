/**
 * Lean tab bench (owner's live WhatsApp test, 10 Dec: the tab crashed, 4 steps took 83 s). Rows: screenshots only when they
 * help (end-of-task check, doubt), the start page is not reloaded when the tab is on it, the Opus step check is off the hot
 * path and a failed check stops the run with nothing saved past it, a big fast page keeps the work bounded.
 * Quality mode is ON in each row (QUALITY_PROOF=off runs them with it off).
 */
import "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setLeanShots, setQualityFirst, setStepCalls } from "@/lib/policy";
import { ytOrder } from "../harness/flows";
import { liteScript, siteScript, viewOf, whatsappScript, youtubeScript } from "../harness/explorer-policy";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { ShotMode } from "../harness/shot";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  // main-green: the switch holds until the world closed (scenario.ts resets it), not only while the body runs.
  scenario(name, { ...o, before: () => { o.before?.(); setQualityFirst(true); } }, fn);
}
const asked = (w: World) => w.ext.framesIn.filter((f) => "shot_ids" in f.raw).length;

q("lean:no-shot-before-every-explore-call", {}, async (w) => {
  w.ext.shotMode = "ok";
  await w.human.say(WA);
  const explores = w.model.byTool("explore_act").length;
  assert.ok(explores >= 3, `the run made several explorer calls (${explores})`);
  assert.ok(asked(w) < explores, `screenshots asked (${asked(w)}) are fewer than explorer calls (${explores}): not one before every call`);
  assert.ok(asked(w) <= 2, `a clean run asks for the end-of-task look only (${asked(w)})`);
});

q("lean:end-of-task-check-carries-a-shot", {}, async (w) => {
  w.ext.shotMode = "ok";
  const run = await ytOrder(w, "play husn song on youtube");
  assert.equal(run?.status, "done");
  const finals = w.model.log.filter((r) => r.tool === "effect_check" && /whole task/.test(r.text));
  assert.equal(finals.length, 1, "one final check");
  assert.ok(finals[0]!.images > 0, "the final check carried the masked picture");
  assert.ok(asked(w) <= 2, `and the run asked for few screenshots (${asked(w)})`);
});

const opens = (w: World) => w.ext.acts.filter((a) => a.op === "OPEN");

q("lean:no-reload-when-tab-already-on-the-start-page", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // The first run reloads the start page once (nothing known about the tab) and the page it shows is remembered. The second
  // run's tab shows the same page, loaded: no OPEN of the start page.
  await w.human.say(WA);
  const first = opens(w).length;
  assert.equal(first, 1, "the first run reloads the start page once");
  await w.human.newChat();
  await w.human.say("message husn saying hello on whatsapp");
  assert.equal(opens(w).length, first, `no second reload: the tab was already on the clean start page (${opens(w).length - first} more)`);
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const stepChecks = (w: World) => w.model.log.filter((r) => r.tool === "effect_check" && !/whole task/.test(r.text));
const explores = (w: World) => w.model.log.filter((r) => r.tool === "explore_act");

// A failed check: the act planned while it ran is NOT sent. The explorer is asked again, with the failure note, and only then
// does the next act go. The step the check was about stays saved and is never done twice (the M1 rule, quality.bench.ts).
q("lean:failed-step-check-holds-back-the-next-act", {}, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  let said = 0;
  w.model.use({
    effect_check: async (req) => {
      if (/whole task/.test(req.text) || said++ > 0) return { happened: "yes", reason: "ok" };
      const lastAct = w.ext.acts.at(-1)?.at ?? 0;
      for (let i = 0; i < 300 && !explores(w).some((e) => e.at > lastAct); i++) await sleep(5); // the planned act is ready before the answer
      return { happened: "no", reason: "the page did not change as intended" };
    },
  });
  const run = await w.human.say(WA).then(() => w.allRuns().then((r) => r.at(-1)));
  const check = stepChecks(w)[0]!;
  assert.equal((check.answer as { happened?: string }).happened, "no");
  const reask = explores(w).find((e) => e.n > check.n && /did not see its effect/.test(e.text));
  assert.ok(reask, "the explorer was asked again with the failure note");
  const next = w.ext.acts.find((a) => a.at > check.at && a.op !== "OPEN");
  assert.ok(next && next.at > reask.at, "no act was sent between the failed check and the new answer of the explorer");
  assert.ok(run && ["done", "ready_to_submit", "waiting_human"].includes(run.status), `the run goes on (${run?.status})`);
});

// "Big page" row: a WhatsApp-sized list (600 chats), three orders in a row (many acts). Screenshots stay at the end-of-task
// looks and doubts (one a run at most when nothing fails), never one per explorer call.
q("lean:big-page-many-acts-bounded-shots", { world: { wa: { contacts: Array.from({ length: 600 }, (_, i) => `Person ${String(i).padStart(3, "0")} Surname`).concat(["chinnu", "husn"]) } } }, async (w) => {
  w.ext.shotMode = "ok";
  for (const who of ["chinnu", "husn", "chinnu"]) {
    await w.human.newChat();
    await w.human.say(`message ${who} saying hi on whatsapp`);
  }
  const acts = w.ext.acts.filter((a) => a.reply === "ok").length;
  const calls = w.model.byTool("explore_act").length;
  assert.ok(acts >= 9, `many acts (${acts})`);
  assert.ok(asked(w) <= 3, `screenshots asked stay bounded (${asked(w)} for ${calls} explorer calls and ${acts} acts)`);
  assert.ok(w.ext.shotsSent.length <= 3, `and few were taken (${w.ext.shotsSent.length})`);
});

// ── JPEG frames (what the lean-tab extension sends): the server's refusals, through the whole run ─────────────────────────
// Lean mode is off here only so that a WhatsApp run (fields, echoed values) asks for pictures often; the frames are JPEG.
const jpegRow = (mode: ShotMode, sent: boolean) => q(`lean:jpeg-frame-${mode}`, {}, async (w) => {
  setLeanShots(false); // until the world closed (scenario.ts resets it)
  {
    w.ext.shotMode = mode;
    await w.human.say(WA);
    assert.ok(w.ext.shotsSent.length > 0 && w.ext.shotsSent.every((s) => s.png.length > 0), "JPEG frames were sent");
    const images = w.model.log.filter((r) => r.images > 0).length;
    if (sent) assert.ok(images > 0, "a covered JPEG of the right size reaches the page-reading call");
    else if (mode === "jpeg-dyn-skipped") {
      // Only looks of a page with no dynamic text (a sent bubble, a chat row) may carry a picture, as with PNG (quality-vision.bench.ts).
      const clean = w.ext.shotsSent.filter((s) => s.dyn.length === 0).length;
      assert.ok(images <= clean, `images ${images} <= clean looks ${clean}`);
      assert.ok(w.ext.shotsSent.some((s) => s.dyn.length > 0), "the run had looks with dynamic text");
    } else assert.equal(images, 0, `a JPEG frame that breaks a rule reaches no model (${mode})`);
  }
});
jpegRow("jpeg-ok", true);
jpegRow("jpeg-field-skipped", false);
jpegRow("jpeg-echo-skipped", false);
jpegRow("jpeg-dyn-skipped", false);
jpegRow("jpeg-other-page", false);
jpegRow("jpeg-size-mismatch", false);
jpegRow("jpeg-no-boxes", false);

// ── the check is held before DONE, and a planned list of acts is dropped ──────────────────────────────────────────────
q("lean:failed-last-step-check-blocks-done", {}, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "yes", reason: "ok" } : { happened: "no", reason: "cannot see it" }) });
  await ytOrder(w, "play husn song on youtube");
  const checks = stepChecks(w);
  const final = w.model.log.find((r) => r.tool === "effect_check" && /whole task/.test(r.text));
  assert.ok(final && checks.length > 0, "step checks and a final check ran");
  const last = checks.at(-1)!;
  const reask = explores(w).find((e) => e.n > last.n && e.n < final.n && /did not see its effect/.test(e.text));
  assert.ok(reask, "between the last step check (no) and the final check the explorer looked again: DONE was held back once");
});

q("lean:failed-step-check-drops-the-rest-of-a-planned-list", { world: { yt: { enterIgnored: true } } }, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  const base = siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });
  w.model.use({ explore_act: (req: Parameters<typeof base>[0]) => {
    const one = base(req);
    const v = viewOf(req);
    const btn = v.rows.find((r) => r.role === "button" && r.label === "Search");
    return { acts: one.op === "TYPE" && btn ? [one, { op: "CLICK", target_id: btn.id, reason: "start the search" }] : [one] };
  } });
  let said = 0;
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) || said++ > 0 ? { happened: "yes", reason: "ok" } : { happened: "no", reason: "cannot see it" }) });
  await ytOrder(w, "play husn song on youtube");
  const no = stepChecks(w).find((r) => (r.answer as { happened?: string } | undefined)?.happened === "no");
  assert.ok(no, "a step check said no");
  const reask = explores(w).find((e) => e.n > no.n && /did not see its effect/.test(e.text));
  assert.ok(reask, "the explorer was asked again with the note");
  const next = w.ext.acts.find((a) => a.at > no.at && a.op !== "OPEN");
  assert.ok(next && next.at > reask.at, "the second act of the old list was not sent before the new answer");
});
