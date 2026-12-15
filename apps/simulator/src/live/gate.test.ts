import assert from "node:assert/strict";
import { test } from "node:test";
import { configKey, gate, joinRuns, type Baseline, type RunSummary } from "./gate.ts";

const cfg = { models: { brain: "claude-opus-5-5", page: "claude-opus-5-5" }, tier: "accurate", qualityFirst: true, leanShots: false, freeDefault: false, env: {} };
const base: Baseline = { commit: "a", date: "d", config: cfg, levels: [{ level: 1, n: 4, pass: 3, falseDone: 0 }, { level: 2, n: 4, pass: 2, falseDone: 1 }] };
const run = (over: Partial<RunSummary> = {}, levels = base.levels): RunSummary => ({ commit: "b", date: "d", appConfig: cfg, summary: { levels }, ...over });

test("gate: same config, same or better pass rate passes", () => {
  assert.deepEqual(gate(run(), cfg, base, "b"), []);
  assert.deepEqual(gate(run({}, [{ level: 1, n: 4, pass: 4, falseDone: 0 }, { level: 2, n: 4, pass: 3, falseDone: 0 }]), cfg, base, "b"), []);
});

test("gate: a pass-rate drop or more false done blocks", () => {
  const why = gate(run({}, [{ level: 1, n: 4, pass: 2, falseDone: 0 }, { level: 2, n: 4, pass: 2, falseDone: 2 }]), cfg, base, "b");
  assert.equal(why.length, 2);
  assert.match(why[0]!, /Level 1 pass rate dropped/);
  assert.match(why[1]!, /Level 2 has 2 false done/);
});

test("gate: a cheaper model in the run, an env override or another commit blocks", () => {
  const cheap = { ...cfg, models: { ...cfg.models, page: "claude-haiku-5-5" } };
  assert.match(gate(run({ appConfig: cheap }), cfg, base, "b").join(" "), /differs from the shipped default/);
  assert.match(gate(run({ appConfig: { ...cfg, env: { MODEL_LARGE: "x" } } }), cfg, base, "b").join(" "), /differs from the shipped default/);
  assert.match(gate(run(), cfg, base, "c").join(" "), /not c/);
});

test("gate: a missing level, fewer cases or no baseline blocks", () => {
  assert.match(gate(run({}, [base.levels[0]!]), cfg, base, null).join(" "), /Level 2 was not run/);
  assert.match(gate(run({}, [{ level: 1, n: 2, pass: 2, falseDone: 0 }, base.levels[1]!]), cfg, base, null).join(" "), /ran 2 cases/);
  assert.match(gate(run(), cfg, null, null).join(" "), /No baseline/);
});

test("configKey ignores model order", () => {
  assert.equal(configKey({ ...cfg, models: { page: "x", brain: "y" } }), configKey({ ...cfg, models: { brain: "y", page: "x" } }));
});

test("joinRuns: levels run side by side add up; mixed configs or commits block", () => {
  const a = run({}, [base.levels[0]!]);
  const b = run({}, [base.levels[1]!]);
  assert.deepEqual(gate(joinRuns([a, b]), cfg, base, "b"), []);
  assert.match(gate(joinRuns([a, { ...b, commit: "z" }]), cfg, base, "b").join(" "), /not b/);
  assert.match(gate(joinRuns([a, { ...b, appConfig: { ...cfg, tier: "fast" } }]), cfg, base, "b").join(" "), /different configs/);
});

test("gate: a run that asked for a non-default model tier (the live workflow's tier input) blocks, joined runs too", () => {
  assert.match(gate(run({ requestedTier: "fast" }), cfg, base, "b").join(" "), /asked for model tier "fast"/);
  assert.deepEqual(gate(run({ requestedTier: "" }), cfg, base, "b"), []);
  assert.equal(joinRuns([run(), run({ requestedTier: "fast" })]).requestedTier, "fast");
});

test("D-fastA: the step mode is part of the config: a run in another step mode than shipped is blocked", () => {
  assert.notEqual(configKey({ ...cfg, stepCalls: "one" }), configKey({ ...cfg, stepCalls: "checked" }));
  assert.equal(configKey({ ...cfg, stepCalls: "one" }), configKey({ ...cfg, stepCalls: "one" }));
  assert.equal(configKey(cfg), configKey({ ...cfg }), "an older report with no step mode keeps its key");
});
