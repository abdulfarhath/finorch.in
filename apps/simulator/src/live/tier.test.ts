// The live workflow's `tier` input: empty = the shipped default, "fast" = FINORCH_MODEL_TIER=fast; report.json records the
// effective config and the release gate blocks any run that is not the shipped default.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { gate, joinRuns, type Baseline, type RunSummary } from "./gate.ts";
import { renderReport, reportJson } from "./report.ts";
import { liveTier, tierEnv, tierMismatch } from "./tier.ts";

const shipped = { models: { brain: "claude-opus-5-5", page: "claude-opus-5-5" }, tier: "accurate", qualityFirst: true, leanShots: false, freeDefault: false, env: {} };
const fast = { ...shipped, models: { ...shipped.models, page: "claude-sonnet-5-5" }, tier: "fast", env: { FINORCH_MODEL_TIER: "fast" } };
const base: Baseline = { commit: "a", date: "d", config: shipped, levels: [{ level: 1, n: 2, pass: 1, falseDone: 0 }] };
const run = (over: Partial<RunSummary> = {}): RunSummary => ({ commit: "b", date: "d", appConfig: shipped, summary: { levels: base.levels }, ...over });

test("live tier: the input is empty (shipped default) or fast; anything else stops the run", () => {
  assert.equal(liveTier(undefined), null, "a local run leaves the env as it is");
  for (const t of ["", "  ", "default", "Shipped"]) assert.equal(liveTier(t), "");
  assert.equal(liveTier(" FAST "), "fast");
  assert.throws(() => liveTier("cheap"), /unknown live tier "cheap"/);
});

test("live tier: fast sets FINORCH_MODEL_TIER for the app; empty removes an override; unset touches nothing", () => {
  const env: NodeJS.ProcessEnv = {};
  tierEnv("fast", env);
  assert.equal(env.FINORCH_MODEL_TIER, "fast");
  tierEnv("", env);
  assert.equal("FINORCH_MODEL_TIER" in env, false);
  const local: NodeJS.ProcessEnv = { FINORCH_MODEL_TIER: "fast" };
  tierEnv(null, local);
  assert.equal(local.FINORCH_MODEL_TIER, "fast");
});

test("live tier: the app's effective config must be the tier asked for", () => {
  assert.equal(tierMismatch("fast", fast), null);
  assert.match(tierMismatch("fast", shipped) ?? "", /asked for tier fast, the app runs accurate/);
  assert.equal(tierMismatch("", shipped), null);
  assert.match(tierMismatch("", { ...shipped, env: { FINORCH_MODEL_TIER: "fast" } }) ?? "", /shipped default/);
  assert.equal(tierMismatch(null, fast), null);
});

test("live tier: report.json records the tier asked for and the effective config; the gate blocks a fast run", () => {
  const input = { date: "d", appUrl: "a", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases: [], ownerTodo: [], appConfig: fast, requestedTier: "fast" };
  const json = JSON.parse(reportJson(input)) as RunSummary & { appConfig: typeof fast };
  assert.equal(json.requestedTier, "fast");
  assert.equal(json.appConfig.tier, "fast");
  assert.equal(json.appConfig.models.page, "claude-sonnet-5-5");
  assert.match(renderReport(input), /\| Tier asked by the workflow \(tier input\) \| fast \|/);
  assert.match(renderReport({ ...input, requestedTier: "" }), /\| Tier asked by the workflow \(tier input\) \| shipped default \|/);
  const why = gate(json, shipped, base, null).join(" ");
  assert.match(why, /differs from the shipped default/);
  assert.match(why, /asked for model tier "fast"/);
  // The shipped default (empty tier) passes as before; one fast level among side-by-side runs blocks the joined run.
  assert.deepEqual(gate(run({ requestedTier: "" }), shipped, base, "b"), []);
  assert.match(gate(joinRuns([run(), run({ requestedTier: "fast" })]), shipped, base, "b").join(" "), /asked for model tier "fast"/);
});

test("live tier: the workflow has the tier input (empty default) and passes it to the harness only as LIVE_TIER", () => {
  const yml = fs.readFileSync(path.resolve(import.meta.dirname, "../../../../.github/workflows/live-test.yml"), "utf8");
  assert.equal((yml.match(/^ {6}tier:\n(?: {8}.*\n)*? {8}default: ""$/gm) ?? []).length, 2, "workflow_dispatch and workflow_call both default to empty");
  assert.match(yml, /LIVE_TIER: \$\{\{ inputs\.tier \|\| '' \}\}/);
  assert.doesNotMatch(yml, /FINORCH_MODEL_TIER:/, "the workflow never sets the tier itself (tier.ts does, from LIVE_TIER)");
});
