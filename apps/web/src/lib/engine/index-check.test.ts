// D-fastA: the executor's index check (option A). Ids, roles and states only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { badIndex, badIndexNote } from "./index-check";

const snap = {
  els: [
    { id: 1, role: "textbox" as const, label: "Search" },
    { id: 2, role: "button" as const, label: "Go" },
    { id: 3, role: "button" as const, label: "Save", state: "disabled" as const },
    { id: 4, role: "combobox" as const, label: "State" },
    { id: 5, role: "text" as const, label: "Hello" },
    { id: 6, role: "textbox" as const, label: "Notes", state: "disabled" as const },
  ],
};

test("a real, enabled node is a good index for every op that names one", () => {
  assert.equal(badIndex(snap, { op: "CLICK", target_id: 2 }), undefined);
  assert.equal(badIndex(snap, { op: "TYPE", target_id: 1 }), undefined);
  assert.equal(badIndex(snap, { op: "TYPE", target_id: 4 }), undefined, "a combobox takes typing (autocomplete)");
  assert.equal(badIndex(snap, { op: "SELECT", target_id: 4 }), undefined);
  assert.equal(badIndex(snap, { op: "CLICK", target_id: 5 }), undefined, "a click on page text is allowed (chat rows, messages)");
  assert.equal(badIndex(snap, { op: "DRAG", target_id: 5, to_id: 2 }), undefined);
});

test("ops without an element are never refused here", () => {
  for (const op of ["OPEN", "DONE", "STUCK", "ASK", "GATE", "SCROLL", "WAIT", "EXTRACT"]) assert.equal(badIndex(snap, { op }), undefined, op);
});

test("an id that is not in the table, a disabled node, or a TYPE onto a non-box is bad", () => {
  assert.match(badIndex(snap, { op: "CLICK", target_id: 99 })!, /99 is not in the current table/);
  assert.match(badIndex(snap, { op: "CLICK", target_id: 3 })!, /3 is disabled/);
  assert.match(badIndex(snap, { op: "TYPE", target_id: 6 })!, /6 is disabled/);
  assert.match(badIndex(snap, { op: "TYPE", target_id: 2 })!, /is a button, not a box/);
  assert.match(badIndex(snap, { op: "TYPE", target_id: 5 })!, /is a text, not a box/);
  assert.match(badIndex(snap, { op: "CLICK" })!, /names no element id/);
  assert.match(badIndex(snap, { op: "DRAG", target_id: 5, to_id: 77 })!, /77 \(where to drop\)/);
  assert.match(badIndex(snap, { op: "DRAG", target_id: 5 })!, /no drop element/);
});

test("the re-ask note names the step and the fault, capped, with no page text", () => {
  const n = badIndexNote("open the chat", "element 9 is disabled");
  assert.match(n, /^"open the chat": not done, element 9 is disabled\./);
  assert.ok(badIndexNote("x".repeat(400), "y").length <= 300);
  assert.ok(!n.includes("Hello") && !n.includes("Save"), "no labels of the page");
});
