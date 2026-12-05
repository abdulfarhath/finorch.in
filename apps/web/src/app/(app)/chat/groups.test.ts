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

// M8 F5: a hint (or a new hand-off of the same run) replaces the run's earlier your-turn card: only the newest shows.
import { latestTurnsOnly } from "./groups";

const turn = (id: string, runId: string) => ({ id, role: "assistant" as const, card: { t: "your_turn", data: { runId } } });
const text = (id: string, role: "user" | "assistant" = "assistant") => ({ id, role, card: { t: "text", data: { markdown: id } } });

test("F5: only the newest your_turn card of each run is shown; other cards stay", () => {
  const thread = [turn("a", "r1"), text("hint", "user"), text("got it"), turn("b", "r1"), turn("c", "r2"), text("x")];
  assert.deepEqual(latestTurnsOnly(thread).map((m) => m.id), ["hint", "got it", "b", "c", "x"]);
});

test("F5: a thread without your_turn cards is unchanged; a card without run id stays", () => {
  const thread = [text("1"), text("2", "user"), { id: "n", role: "assistant" as const, card: { t: "your_turn", data: {} } }];
  assert.deepEqual(latestTurnsOnly(thread).map((m) => m.id), ["1", "2", "n"]);
});
