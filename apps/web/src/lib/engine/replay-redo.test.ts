// CORE2-2 (D-core2-2b): the replay redo mark ("type it again" in a replay run).
import assert from "node:assert/strict";
import { test } from "node:test";
import { redoMark } from "./replay-redo";

const steps = [{ id: "open", op: "CLICK" }, { id: "search", op: "TYPE" }, { id: "row", op: "CLICK" }, { id: "msg", op: "TYPE" }, { id: "send", op: "CLICK" }];

test("redoMark: the mark goes back to the step before the last typing step done", () => {
  assert.equal(redoMark(steps, "msg"), "row", "at the approve card: the message is typed again");
  assert.equal(redoMark(steps, "row"), "open", "the search box is typed again");
  assert.equal(redoMark(steps, "search"), "open");
  assert.equal(redoMark([{ id: "a", op: "TYPE" }], "a"), null, "the first step: from the start");
});

test("redoMark: nothing typed yet, or no mark: nothing to redo", () => {
  assert.equal(redoMark(steps, "open"), undefined);
  assert.equal(redoMark(steps, null), undefined);
  assert.equal(redoMark(steps, "gone"), undefined);
});
