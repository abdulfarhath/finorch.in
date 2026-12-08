import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillRules } from "@orchesh/shared";
import { CHECK_LOOKS_MAX, checkFailedMessage, checkVerdict, missingWords } from "./check-rules";
import { finalCheck } from "./final-check";

const rules: SkillRules = { v: 1, failure: [], check: [{ id: "c1", expect: { text: "Acknowledgement number" } }, { id: "c2", expect: { text: "Done", role: "heading" } }] };
const page = [{ role: "text", label: "Your Acknowledgement Number is below" }, { role: "heading", label: "Done" }];

test("every check shown: pass (case folded)", () => {
  assert.deepEqual(checkVerdict(rules, page, 0), { kind: "pass" });
});
test("no rules: pass", () => {
  assert.deepEqual(checkVerdict(undefined, [], 0), { kind: "pass" });
  assert.deepEqual(checkVerdict({ v: 1, failure: [], check: [] }, [], 0), { kind: "pass" });
});
test("a missing item: look again until the looks are spent, then fail", () => {
  const els = [{ role: "heading", label: "Done" }];
  for (let i = 0; i < CHECK_LOOKS_MAX; i++) assert.equal(checkVerdict(rules, els, i).kind, "look");
  const v = checkVerdict(rules, els, CHECK_LOOKS_MAX);
  assert.equal(v.kind, "fail");
  if (v.kind === "fail") assert.deepEqual(v.missing.map((m) => m.id), ["c1"]);
});
test("a role or state that does not match is missing; a secret field never matches", () => {
  assert.equal(checkVerdict(rules, [{ role: "text", label: "Acknowledgement number" }, { role: "text", label: "Done" }], CHECK_LOOKS_MAX).kind, "fail");
  assert.equal(checkVerdict(rules, [{ role: "textbox", label: "Acknowledgement number", secret: true }, { role: "heading", label: "Done" }], CHECK_LOOKS_MAX).kind, "fail");
});
test("words: what was missing, in the owner's text", () => {
  const miss = [rules.check[1]!];
  assert.deepEqual(missingWords(miss), ["'Done' (heading) was not shown"]);
  assert.equal(checkFailedMessage(missingWords([rules.check[0]!])), "Check failed: 'Acknowledgement number' was not shown");
});
test("final-check hook returns ok today", async () => {
  assert.deepEqual(await finalCheck({ runId: "r", userId: "u", pageLabels: [] }), { ok: true });
});
