import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillRules } from "@orchesh/shared";
import { RuleStopError, ruleStopFor } from "./rule-stop";

const rules: SkillRules = { v: 1, check: [], failure: [
  { id: "f1", when: { text: "No records found" }, outcome: "nothing to download" },
  { id: "f2", when: { text: "Session expired", role: "error" }, outcome: "signed out" },
] };
const page = [{ role: "heading", label: "Search results" }, { role: "heading", label: "No records found" }];

test("a failure rule fires only after a step was done in the run", () => {
  assert.equal(ruleStopFor(rules, page, false), undefined, "the start page never ends a run");
  assert.equal(ruleStopFor(rules, page, true)?.outcome, "nothing to download");
});

test("no rules, or a page that shows none of them, never stops", () => {
  assert.equal(ruleStopFor(undefined, page, true), undefined);
  assert.equal(ruleStopFor(rules, [{ role: "heading", label: "Results (4)" }], true), undefined);
});

test("role must match when the rule names one, and the owner's order decides", () => {
  assert.equal(ruleStopFor(rules, [{ role: "heading", label: "Session expired" }], true), undefined);
  assert.equal(ruleStopFor(rules, [{ role: "error", label: "Session expired" }], true)?.id, "f2");
  assert.equal(ruleStopFor(rules, [{ role: "error", label: "Session expired" }, ...page], true)?.id, "f1");
});

test("a secret field is never read", () => {
  assert.equal(ruleStopFor(rules, [{ role: "textbox", label: "No records found", secret: true }], true), undefined);
});

test("RuleStopError is a plain error the resolver turns into a stop failure", () => {
  const e = new RuleStopError();
  assert.ok(e instanceof Error);
  assert.equal(e.message, "rule_stop");
});
