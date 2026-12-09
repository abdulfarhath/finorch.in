import assert from "node:assert/strict";
import { test } from "node:test";
import { RULE_ROLES, zSkillRules, type SkillRules } from "@orchesh/shared";
import type { Role } from "@orchesh/snapshot";
import { failureHit, matchWords, missingChecks, shows } from "./skill-rules";

const rules: SkillRules = {
  v: 1,
  failure: [{ id: "none", when: { text: "No records found" }, outcome: "nothing to download" }],
  check: [{ id: "ack", expect: { text: "Acknowledgement number", role: "text" } }, { id: "btn", expect: { text: "Download", role: "button", state: "disabled" } }],
};

test("a rule matches the kept label, folded, narrowed by role and state", () => {
  const els = [{ role: "text", label: "  no   RECORDS found for this period" }];
  assert.equal(failureHit(rules, els)?.outcome, "nothing to download");
  assert.equal(failureHit(rules, [{ role: "text", label: "Records" }]), undefined);
  assert.equal(shows([{ role: "button", label: "Download" }], { text: "download", role: "button", state: "disabled" }), false);
  assert.equal(shows([{ role: "button", label: "Download", state: "disabled" }], { text: "download", role: "button", state: "disabled" }), true);
});

test("a secret field is never matched and a missing label never matches", () => {
  assert.equal(shows([{ role: "textbox", label: "No records found", secret: true }], { text: "No records" }), false);
  assert.equal(shows([{ role: "text" }], { text: "x" }), false);
});

test("missingChecks lists only the checks the page does not show", () => {
  const els = [{ role: "text", label: "Acknowledgement number: shown" }];
  assert.deepEqual(missingChecks(rules, els).map((r) => r.id), ["btn"]);
  assert.deepEqual(missingChecks(undefined, els), []);
  assert.equal(matchWords(rules.check[1]!.expect), "'Download' (button, disabled)");
});

test("the rules schema refuses duplicate ids, empty text and unknown keys", () => {
  assert.ok(zSkillRules.safeParse(rules).success);
  assert.equal(zSkillRules.safeParse({ ...rules, check: [{ id: "none", expect: { text: "x" } }] }).success, false);
  assert.equal(zSkillRules.safeParse({ v: 1, failure: [{ id: "a", when: { text: "  " }, outcome: "x" }], check: [] }).success, false);
  assert.equal(zSkillRules.safeParse({ v: 1, failure: [], check: [{ id: "a", expect: { text: "x", value: "y" } }] }).success, false);
});

test("RULE_ROLES is the snapshot's role list", () => {
  const all: Record<Role, true> = { textbox: true, combobox: true, checkbox: true, radio: true, file: true, button: true, tab: true, link: true, heading: true, error: true, text: true };
  assert.deepEqual([...RULE_ROLES].sort(), Object.keys(all).sort());
});

test("a text-only rule matches free text the snapshot kept only as a hash (R3: no text leaves)", async () => {
  const { textHash } = await import("@orchesh/snapshot");
  const page = { els: [{ role: "text" }], text_hashes: [textHash("No  records found")] };
  assert.equal(failureHit(rules, page)?.id, "none");
  assert.equal(failureHit(rules, { els: [{ role: "text" }], text_hashes: [textHash("Records")] }), undefined);
  // role / state need the element: a hash alone never satisfies a narrowed rule.
  assert.equal(shows(page, { text: "No records found", role: "error" }), false);
  assert.equal(failureHit(rules, page.els), undefined, "a bare element list has no hashes");
});
