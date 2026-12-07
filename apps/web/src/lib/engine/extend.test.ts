// EXT: what an extend run plays as code (the saved steps before the first Send; the loop body), and how its steps are counted.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import { extendSaved, nextExtendStep, planExtend } from "./extend";
import type { ExtendState } from "./extend-types";

const s = (id: string, o: Record<string, unknown> = {}) => ({ id, op: "TYPE", gate: null, by: "ai", intent: id, target: { role: "textbox", label: [id] }, ...o }) as unknown as RecipeStep;
const search = s("s01", { kind: "search", value: "session.contact" });
const open = s("s02", { op: "CLICK", kind: "open_item" });
const type = s("s03", { kind: "type", value: "session.message" });
const send = s("s04", { op: "CLICK", gate: "SUBMIT", by: "gate", kind: "send" });
const steps = [search, open, type, send];

test("no count: the saved steps before the first Send are played", () => {
  assert.deepEqual(planExtend(steps).prefix, ["s01", "s02", "s03"]);
  assert.deepEqual(planExtend(steps, 1).body, []);
});

test("a count of 2 or more: the typing and the Send are the loop body, the rest is the prefix", () => {
  const p = planExtend(steps, 3);
  assert.deepEqual(p.prefix, ["s01", "s02"]);
  assert.deepEqual(p.body, ["s03", "s04"]);
});

test("played steps advance the plan; a gate the plan does not expect uses up no step", () => {
  const ex = { keep: steps, prefixSteps: ["s01", "s02"], played: 0, repeat: { count: 2, stepIds: ["s03", "s04"], countName: "session.repeat_count" } } as unknown as ExtendState;
  extendSaved(ex, { gate: "LOGIN", by: "gate" });
  assert.equal(ex.played, 0);
  extendSaved(ex, { gate: null, by: "ai" });
  extendSaved(ex, { gate: null, by: "ai" });
  assert.equal(ex.played, 2);
  assert.equal(nextExtendStep(ex)?.step.id, "s03");
  extendSaved(ex, { gate: null, by: "ai" });
  extendSaved(ex, { gate: "SUBMIT", by: "gate" });
  assert.equal(ex.iter, 2, "the second iteration starts");
  assert.equal(nextExtendStep(ex)?.step.id, "s03");
  extendSaved(ex, { gate: null, by: "ai" });
  extendSaved(ex, { gate: "SUBMIT", by: "gate" });
  assert.equal(nextExtendStep(ex), undefined, "all iterations played: the explorer takes over");
});
