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

test("loopSendOk: only the loop's own Send at an iteration in range, with the saved Send's control", async () => {
  const { loopSendOk } = await import("./extend");
  const ex = { keep: steps.map((x) => (x.id === "s04" ? { ...x, target: { role: "button", label: ["Send"] } } : x)), prefixSteps: ["s01", "s02"], played: 2, iter: 1, bodyAt: 1, repeat: { count: 2, stepIds: ["s03", "s04"], countName: "session.repeat_count" } } as unknown as ExtendState;
  const send = { role: "button", label: "Send" };
  assert.equal(loopSendOk(ex, send), true);
  assert.equal(loopSendOk(ex, { role: "button", label: "Delete" }), false, "another control is not the loop's Send");
  assert.equal(loopSendOk({ ...ex, bodyAt: 0 }, send), false, "the saved Send is not the next planned step");
  assert.equal(loopSendOk({ ...ex, iter: 3 }, send), false, "a leftover after the loop");
  assert.equal(loopSendOk(ex, send, 2), false, "iteration 1 when 2 or later is wanted");
});
