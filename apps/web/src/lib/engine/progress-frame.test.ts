/**
 * SPEC-3 M13.2: the progress frame names the step to thumbnail (`thumb_step`) only when the last saved step is an
 * action step. A gate step (login, OTP, payment...) is the user's: no thumbnail. The frame stays valid for zServerFrame.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { zServerFrame, type RecipeStep } from "@orchesh/shared";
import { gateStep } from "./step-saver";
import { progressFrame } from "./progress-frame";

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
