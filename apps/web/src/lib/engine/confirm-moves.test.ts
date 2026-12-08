// L-c: after the "page keeps changing" hand-off the move count starts fresh; one move later does not hand off at once.
import assert from "node:assert/strict";
import { test } from "node:test";
import { confirmMoveAllowed } from "./loop";

test("three moves look again, the fourth stops and resets the count", () => {
  const st: { confirmMoves?: number } = {};
  assert.deepEqual([1, 2, 3, 4].map(() => confirmMoveAllowed(st)), [true, true, true, false]);
  assert.equal(st.confirmMoves, undefined, "reset before the hand-off");
  assert.equal(confirmMoveAllowed(st), true, "after Continue a single move looks again");
});
