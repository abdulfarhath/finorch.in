import assert from "node:assert/strict";
import { test } from "node:test";
import type { SkillRules } from "@orchesh/shared";
import { CHECK_LOOKS_MAX, checkFailedMessage, checkVerdict, missingWords } from "./check-rules";
import { finalCheck } from "./final-check";
import { setQualityFirst } from "../policy";
import type { Snapshot } from "@orchesh/snapshot";

const SNAP = { page_sig: "p", els: [] } as unknown as Snapshot;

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
test("final check: quality off, or no page / db, is ok with no model call", async () => {
  assert.deepEqual(await finalCheck({ runId: "r", userId: "u", pageLabels: [] }), { ok: true });
  let calls = 0;
  const check = async () => { calls++; return { happened: "no" as const, reason: "x" }; };
  setQualityFirst(false);
  try {
    assert.deepEqual(await finalCheck({ runId: "r", userId: "u", pageLabels: [], snap: SNAP, db: (fn) => fn({} as never), check }), { ok: true });
  } finally { setQualityFirst(null); }
  assert.equal(calls, 0);
});
test("final check (quality on): yes and unsure pass; no fails with the model's reason as the missing words", async () => {
  setQualityFirst(true);
  try {
    const at = (happened: "yes" | "no" | "unsure", reason = "r") => finalCheck({
      runId: "r", userId: "u", pageLabels: [], goal: "file the return", snap: SNAP, db: (fn) => fn({} as never),
      check: async (_t, _c, o) => { assert.match(o.intent, /^The whole task is finished: file the return/); return { happened, reason }; },
    });
    assert.deepEqual(await at("yes"), { ok: true });
    assert.deepEqual(await at("unsure", "no_key"), { ok: true });
    assert.deepEqual(await at("no", "the receipt is not shown"), { ok: false, missing: ["the final check does not see the result (the receipt is not shown)"] });
  } finally { setQualityFirst(null); }
});
