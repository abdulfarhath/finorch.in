// main-green: a `stale_target` refusal (the act never ran) re-resolves the step on the newest look, at most twice per step.
import assert from "node:assert/strict";
import { test } from "node:test";
import { staleRetryAllowed } from "./loop";

test("two re-looks per step, the third goes to the owner and resets the count", () => {
  const st: { staleTries?: { stepId: string; n: number } } = {};
  assert.deepEqual([1, 2, 3].map(() => staleRetryAllowed(st, "s03")), [true, true, false]);
  assert.equal(st.staleTries, undefined, "reset before the hand-over");
  assert.equal(staleRetryAllowed(st, "s03"), true, "after the owner's step the count starts fresh");
});

test("another step starts its own count", () => {
  const st: { staleTries?: { stepId: string; n: number } } = {};
  assert.equal(staleRetryAllowed(st, "s03"), true);
  assert.equal(staleRetryAllowed(st, "s03"), true);
  assert.equal(staleRetryAllowed(st, "s04"), true, "a new step is not charged with the last step's re-looks");
  assert.deepEqual(st.staleTries, { stepId: "s04", n: 1 });
});
