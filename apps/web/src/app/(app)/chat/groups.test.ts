/** M4 W1: consecutive messages from the same side form one group. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupBySide } from "./groups";

const m = (id: string, role: "user" | "assistant") => ({ id, role });

test("an empty thread has no groups", () => {
  assert.deepEqual(groupBySide([]), []);
});

test("consecutive messages of one side share a group; a side change starts a new one", () => {
  const g = groupBySide([m("a", "user"), m("b", "user"), m("c", "assistant"), m("d", "assistant"), m("e", "assistant"), m("f", "user")]);
  assert.deepEqual(g.map((x) => [x.side, x.key, x.items.map((i) => i.id)]), [
    ["you", "a", ["a", "b"]],
    ["agent", "c", ["c", "d", "e"]],
    ["you", "f", ["f"]],
  ]);
});

test("order is kept and every message is in exactly one group", () => {
  const list = [m("1", "assistant"), m("2", "user"), m("3", "assistant"), m("4", "assistant")];
  const g = groupBySide(list);
  assert.deepEqual(g.flatMap((x) => x.items), list);
  assert.deepEqual(g.map((x) => x.side), ["agent", "you", "agent"]);
});
