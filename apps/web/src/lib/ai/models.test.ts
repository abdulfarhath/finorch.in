import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setQualityFirst } from "../policy";
import { MODEL_IDS, lowEffortAllowed, modelFor, modelMap, modelOpt, modelTier, setModelTier } from "./models";

afterEach(() => { setQualityFirst(null); setModelTier(null); delete process.env.QUALITY_PAGE_MODEL; delete process.env.FINORCH_MODEL_TIER; });

test("accurate tier (the default): every role but label is Opus; no low effort", () => {
  setQualityFirst(true);
  assert.equal(modelTier(), "accurate");
  for (const r of ["page", "check", "confirm", "look", "heal", "plan", "brain", "route"] as const) assert.equal(modelFor(r), MODEL_IDS.opus, r);
  assert.equal(modelFor("label"), undefined, "trivial labels stay small");
  assert.equal(lowEffortAllowed(), false);
  process.env.QUALITY_PAGE_MODEL = "sonnet";
  assert.equal(modelFor("page"), MODEL_IDS.opus, "the accurate tier ignores the page-model override");
});

test("FINORCH_MODEL_TIER env: fast gives the old models, anything else is accurate", () => {
  setQualityFirst(true);
  process.env.FINORCH_MODEL_TIER = "fast";
  assert.equal(modelTier(), "fast");
  assert.equal(modelFor("page"), MODEL_IDS.sonnet);
  assert.equal(modelFor("confirm"), MODEL_IDS.sonnet);
  assert.equal(lowEffortAllowed(), true);
  for (const r of ["check", "heal", "plan", "brain", "route", "look"] as const) assert.equal(modelFor(r), MODEL_IDS.opus, r);
  process.env.FINORCH_MODEL_TIER = "bogus";
  assert.equal(modelTier(), "accurate");
  process.env.FINORCH_MODEL_TIER = "FAST";
  assert.equal(modelTier(), "fast");
});

test("fast tier: Opus checks, repairs, plans and thinks; Sonnet reads pages", () => {
  setQualityFirst(true);
  setModelTier("fast");
  assert.equal(modelFor("page"), MODEL_IDS.sonnet);
  for (const r of ["check", "heal", "plan", "brain", "route", "look"] as const) assert.equal(modelFor(r), "claude-opus-5-5", r);
  assert.equal(modelFor("confirm"), "claude-sonnet-5-5");
  assert.equal(modelFor("label"), undefined, "trivial labels stay small");
  assert.equal(modelMap().page, "claude-sonnet-5-5");
});

test("fast tier: page reading is one switch", () => {
  setQualityFirst(true);
  setModelTier("fast");
  process.env.QUALITY_PAGE_MODEL = "opus";
  assert.equal(modelFor("page"), "claude-opus-5-5");
});

test("quality off: no model is named, call() picks as before", () => {
  setQualityFirst(false);
  for (const r of ["page", "check", "heal", "plan", "brain", "route"] as const) assert.equal(modelFor(r), undefined);
  assert.deepEqual(modelOpt("brain"), {});
});
