// Live run 4 (ti-drag): the DRAG act through each contract: the explorer's answer, the act the extension runs, the
// saved step, the self-heal's act and the value-blind table that shows a draggable item.
import assert from "node:assert/strict";
import { test } from "node:test";
import { zRecipeStep, zRunAct } from "@orchesh/shared";
import { snapshot, toBudgetTable, toTable, type SnapNode } from "@orchesh/snapshot";
import { zExploreAct } from "./explore-schema";
import { actionStep, labelsOf } from "./step-saver";
import { healAct } from "./replay-v4";

test("the explorer's DRAG names the item and another element to drop it on", () => {
  assert.ok(zExploreAct.safeParse({ op: "DRAG", target_id: 1, to_id: 2, reason: "drag a onto b" }).success);
  assert.equal(zExploreAct.safeParse({ op: "DRAG", target_id: 1, reason: "drag a" }).success, false, "no place");
  assert.equal(zExploreAct.safeParse({ op: "DRAG", target_id: 1, to_id: 1, reason: "drag a" }).success, false, "onto itself");
  assert.equal(zExploreAct.safeParse({ op: "DRAG", to_id: 2, reason: "drag" }).success, false, "no item");
});

test("the act the extension runs: DRAG needs target_id and another to_id; no other op has to_id; no value", () => {
  assert.ok(zRunAct.safeParse({ op: "DRAG", target_id: 1, to_id: 2, reason: "drag a onto b" }).success);
  assert.equal(zRunAct.safeParse({ op: "DRAG", target_id: 1, reason: "x" }).success, false);
  assert.equal(zRunAct.safeParse({ op: "DRAG", target_id: 1, to_id: 1, reason: "x" }).success, false);
  assert.equal(zRunAct.safeParse({ op: "CLICK", target_id: 1, to_id: 2, reason: "x" }).success, false);
});

test("a saved DRAG step keeps the drop place as role + labels, and is a valid recipe step", () => {
  const step = actionStep({
    id: "s1", intent: "drag a onto b", page: "p", role: "text", labels: ["#column-a"], op: "DRAG",
    to: { role: "text", labels: ["#column-b", "text 2"] }, expect: {}, by: "ai",
  });
  assert.deepEqual(step.to, { role: "text", label: ["#column-b", "text 2"] });
  assert.ok(zRecipeStep.safeParse(step).success);
  // A place with no label at all still gets one (its role), so the step stays valid.
  const bare = actionStep({ id: "s2", intent: "drag", page: "p", role: "text", labels: ["text 1"], op: "DRAG", to: { role: "text", labels: [] }, expect: {}, by: "ai" });
  assert.ok(zRecipeStep.safeParse(bare).success);
  assert.equal(actionStep({ id: "s3", intent: "go", page: "p", role: "button", labels: ["Go"], op: "CLICK", to: { role: "text", labels: ["x"] }, expect: {}, by: "ai" }).to, undefined);
});

test("the self-heal's DRAG is kept (code adds the place); anything odd is still BLOCKED", () => {
  assert.deepEqual(healAct({ op: "DRAG", target_id: 1, reason: "drag a" }), { op: "DRAG", target_id: 1, reason: "drag a" });
  assert.equal(healAct({ op: "DRAG", reason: "drag" }).op, "BLOCKED");
});

// A DomLike-free snapshot node, as the adapter builds it.
const node = (tag: string, attrs: Record<string, string> = {}, children: SnapNode<unknown>[] = [], text = "", key?: string): SnapNode<unknown> =>
  ({ tag, attrs, text, children, ...(key ? { key } : {}) });

test("value-blind table: a draggable item's text shows as `<para …> draggable` (never its words) and keeps its #key", () => {
  const root = node("body", {}, [
    node("h3", {}, [], "Drag and Drop"),
    node("div", { id: "columns" }, [
      node("div", { draggable: "true", id: "column-a" }, [node("header", {}, [], "A")], "", "column-a"),
      node("div", { draggable: "true", id: "column-b" }, [node("header", {}, [], "B")], "", "column-b"),
      node("p", {}, [], "Some other words"),
    ]),
  ]);
  const s = snapshot(root, { url: "https://books.test/drag_and_drop" }).snapshot;
  const drag = s.els.filter((e) => e.drag);
  assert.deepEqual(drag.map((e) => e.key), ["column-a", "column-b"]);
  assert.ok(drag.every((e) => e.label === undefined), "the item's own text is not static: no label");
  const table = toBudgetTable(s).text;
  assert.match(table, /\[1\] text <para len=1 digits=no> draggable/);
  assert.match(table, /\[2\] text <para len=1 digits=no> draggable/);
  assert.doesNotMatch(table, /column-a|Some other words/, "keys never reach the AI; plain non-static text is still dropped");
  assert.doesNotMatch(toTable(s), /column-/);
  // The step saver keeps the item by its key.
  assert.deepEqual(labelsOf(s, drag[0]), ["#column-a"]);
});
