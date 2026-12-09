import assert from "node:assert/strict";
import { test } from "node:test";
import { shotNeededForExplore } from "./shot-policy";

test("lean tab: a clean routine step takes no screenshot; a failure, a note or the ladder does", () => {
  assert.equal(shotNeededForExplore({ tries: 0 }), false);
  assert.equal(shotNeededForExplore({ tries: 1 }), true);
  assert.equal(shotNeededForExplore({ tries: 0, lastError: "x" }), true);
  assert.equal(shotNeededForExplore({ tries: 0, ladder: { kind: "stuck" } }), true);
});
