import assert from "node:assert/strict";
import { test } from "node:test";
import { DONE_LOOKS_MAX, doneLookAllowed, shotNeededForExplore } from "./shot-policy";

test("lean tab: a clean routine step takes no screenshot; a failure, a note or the ladder does", () => {
  assert.equal(shotNeededForExplore({ tries: 0 }), false);
  assert.equal(shotNeededForExplore({ tries: 1 }), true);
  assert.equal(shotNeededForExplore({ tries: 0, lastError: "x" }), true);
  assert.equal(shotNeededForExplore({ tries: 0, ladder: { kind: "stuck" } }), true);
});

test("lean tab: at most two end-of-task looks per run", () => {
  assert.equal(DONE_LOOKS_MAX, 2);
  assert.equal(doneLookAllowed(0), true);
  assert.equal(doneLookAllowed(1), true);
  assert.equal(doneLookAllowed(2), false);
});
