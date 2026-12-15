/**
 * SPEC-3 M13.2: the progress frame names the step to thumbnail (`thumb_step`) only when the last saved step is an
 * action step. A gate step (login, OTP, payment...) is the user's: no thumbnail. The frame stays valid for zServerFrame.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { zServerFrame, type RecipeStep } from "@orchesh/shared";
import { gateStep } from "./step-saver";
import { planOf, planWaitOf, progressFrame } from "./progress-frame";

/** sendToRun adds the run id and sequence number before the frame leaves. */
const valid = (f: object) => zServerFrame.safeParse({ ...f, run_id: "0190a000-0000-7000-8000-000000000061", seq: 1 }).success;

const act: RecipeStep = {
  id: "s01", intent: "press Next", page: "sig_a", target: { role: "button", label: ["Next"] }, op: "CLICK", expect: {}, gate: null, by: "ai",
};

test("M13.2: an action step as the last saved step gets thumb_step", () => {
  const f = progressFrame([act]);
  assert.equal(f.thumb_step, "s01");
  assert.ok(valid(f));
});

test("M13.2: a gate step (your turn) as the last saved step gets no thumbnail", () => {
  for (const kind of ["LOGIN", "OTP", "CAPTCHA", "PAYMENT", "SUBMIT"] as const) {
    const f = progressFrame([act, gateStep("s02", kind, "sig_a")]);
    assert.equal("thumb_step" in f, false, kind);
    assert.ok(valid(f), kind);
  }
});

test("M13.2: no saved step, no thumbnail", () => {
  assert.equal("thumb_step" in progressFrame([]), false);
});

// ── Panel feature 5: the checklist in the progress frame ─────────────────────────────────────────────────────────

const PLAN = ["Open WhatsApp", "Search for the contact", "Type the message", "You press Send"];

test("panel 5: the frame carries the plan; ticks are planDone's only, never the model's plan_step (planAt)", () => {
  const ls = { plan: PLAN, planDone: 1, planAt: 3 };
  const f = progressFrame([act], undefined, planOf(ls, planWaitOf({ status: "running", phase: "explore" })));
  assert.ok(valid(f));
  assert.equal(f.plan?.done, 1, "the model said it is on item 3: no tick for that");
  assert.deepEqual(f.plan?.items.map((i) => i.state), ["done", "now", "todo", "todo"]);
  assert.equal("plan" in progressFrame([act]), false, "no plan: no checklist");
});

test("panel 5: what the next item shows: the user's hold, a stuck step's red cross, a finished run", () => {
  assert.deepEqual(planWaitOf({ status: "waiting_human", openGate: "CAPTCHA", phase: "gate" }), { kind: "you" });
  assert.deepEqual(planWaitOf({ status: "paused", phase: "explore", held: "take_over" }), { kind: "you" });
  assert.deepEqual(planWaitOf({ status: "paused", phase: "explore", held: "pause" }), { kind: "you" });
  assert.deepEqual(planWaitOf({ status: "waiting_human", phase: "stuck", stuck: { tries: 3 } }), { kind: "fail", why: "tried 3 times" });
  assert.deepEqual(planWaitOf({ status: "waiting_human", phase: "stuck", stuck: { tries: 1, load: true } }), { kind: "fail", why: "the page did not load" });
  assert.deepEqual(planWaitOf({ status: "running", phase: "ask" }), { kind: "you" });
  assert.deepEqual(planWaitOf({ status: "done" }), { kind: "idle" });
  assert.deepEqual(planWaitOf({ status: "running", phase: "explore" }), { kind: "working" });
});
