import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setQualityFirst } from "../policy";
import { MODEL_IDS, modelFor, modelMap, modelOpt } from "./models";

afterEach(() => { setQualityFirst(null); delete process.env.QUALITY_PAGE_MODEL; });

test("quality on: Opus checks, repairs, plans and thinks; Sonnet reads pages", () => {
  setQualityFirst(true);
  assert.equal(modelFor("page"), MODEL_IDS.sonnet);
  for (const r of ["check", "heal", "plan", "brain", "route", "look"] as const) assert.equal(modelFor(r), "claude-opus-5-5", r);
  assert.equal(modelFor("confirm"), "claude-sonnet-5-5");
  assert.equal(modelFor("label"), undefined, "trivial labels stay small");
  assert.equal(modelMap().page, "claude-sonnet-5-5");
});

test("page reading is one switch", () => {
  setQualityFirst(true);
  process.env.QUALITY_PAGE_MODEL = "opus";
  assert.equal(modelFor("page"), "claude-opus-5-5");
});

test("quality off: no model is named, call() picks as before", () => {
  setQualityFirst(false);
  for (const r of ["page", "check", "heal", "plan", "brain", "route"] as const) assert.equal(modelFor(r), undefined);
  assert.deepEqual(modelOpt("brain"), {});
});
