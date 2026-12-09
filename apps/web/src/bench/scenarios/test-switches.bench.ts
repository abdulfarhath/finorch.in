/**
 * main-green: the process-wide test switches (scenario.ts `before` / `resetTestSwitches`). A row's switches hold for its whole
 * life, including the run work still going when its body returns (`w.idle()`), and never leak into the next row of the file.
 * The lean-tab wrapper used to reset quality mode when the body returned: a step check still running then finished with it off.
 * Rows run in file order (node:test runs one file's tests one after the other).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { leanShots, qualityFirst, setLeanShots, setQualityFirst } from "@/lib/policy";
import { later } from "@/lib/later";
import { scenario } from "../harness/scenario";

const ROW = { invariants: false as const };
const seen: { quality?: boolean; lean?: boolean } = {};

scenario("switches:hold-through-the-work-left-after-the-body", { ...ROW, before: () => setQualityFirst(true) }, async () => {
  setLeanShots(false);
  assert.equal(qualityFirst(), true, "before() set the switch for the row");
  // Work the row started that ends after its body returned (a step check off the hot path does this): it sees the row's switches.
  later("bench switches", () => { seen.quality = qualityFirst(); seen.lean = leanShots(); }, 50);
});

scenario("switches:reset-before-the-next-row", ROW, async () => {
  assert.deepEqual(seen, { quality: true, lean: false }, "the work left after the body ran with the row's switches");
  assert.equal(qualityFirst(), false, "the next row starts from the env (QUALITY_FIRST=0 in the bench)");
  assert.equal(leanShots(), true, "lean shots are back to the env default");
  setQualityFirst(true); // left set on purpose: the next row must not see it
});

scenario("switches:a-body-that-sets-a-switch-does-not-leak", ROW, async () => {
  assert.equal(qualityFirst(), false, "the switch the last row left set was reset after its world closed");
});
