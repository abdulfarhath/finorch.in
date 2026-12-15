// Live run 7 (gh-file-l2, main 9ba4593): code's own DONE look once every plan item is ticked (shouldProbe, the pure rule).
import { test } from "node:test";
import assert from "node:assert/strict";
import { shouldProbe } from "./training";

const base = { quality: true, plan: 4, ticked: 4, steps: 3, told: false, busy: false, gate: false } as const;

test("live run 7: the plan all ticked after a saved step: code asks the final check itself, once per step count", () => {
  assert.equal(shouldProbe(base), true);
  assert.equal(shouldProbe({ ...base, probedAt: 3 }), false, "once for this step count");
  assert.equal(shouldProbe({ ...base, probedAt: 2 }), true, "a new step saved since: look again");
  assert.equal(shouldProbe({ ...base, action: "play" }), true);
  assert.equal(shouldProbe({ ...base, action: "other" }), true);
});

test("live run 7: no look while the plan is open, with no step, with quality off, or mid-list / ladder / gate", () => {
  assert.equal(shouldProbe({ ...base, ticked: 3 }), false);
  assert.equal(shouldProbe({ ...base, plan: 0, ticked: 0 }), false, "no plan");
  assert.equal(shouldProbe({ ...base, steps: 0 }), false);
  assert.equal(shouldProbe({ ...base, quality: false }), false, "no final check without quality mode: a DONE would go unchecked");
  assert.equal(shouldProbe({ ...base, busy: true }), false);
  assert.equal(shouldProbe({ ...base, gate: true }), false);
  assert.equal(shouldProbe({ ...base, told: true }), false);
});

test("live run 7: an order whose end is an answer, a file, a send, a payment or a form is never ended by the look", () => {
  for (const action of ["extract", "download", "send_message", "send_email", "pay", "fill_form"]) {
    assert.equal(shouldProbe({ ...base, action }), false, action);
  }
});
