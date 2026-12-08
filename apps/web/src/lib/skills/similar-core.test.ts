import assert from "node:assert/strict";
import { test } from "node:test";
import { cosine, embed, LIKELY, SAME_SKILL, skillDoc, tokens } from "./similar-core";
import { preferStep, stepKeyOf, targetOnPage } from "./step-memory";

test("words fold to concepts; Hinglish glue and fillers drop", () => {
  assert.deepEqual(tokens("ping chinnu on wa"), ["c:msg", "chinnu", "c:whatsapp", "c:msg"]);
  assert.deepEqual(tokens("chinnu ko hi bhejo"), ["chinnu", "hi", "c:msg"]);
  assert.deepEqual(tokens("the {contact} row"), ["row"], "a template is no word");
});

test("embed is deterministic, unit length, and empty text is the zero vector", () => {
  const a = embed("msg chinnu"), b = embed("msg chinnu");
  assert.deepEqual(a, b);
  assert.ok(Math.abs(cosine(a, a) - 1) < 1e-9);
  assert.equal(cosine(embed("   "), a), 0);
});

test("the skill text holds labels only (no site keys, no values)", () => {
  const d = skillDoc({ name: "Chat message sending", sites: ["web.whatsapp.com"], steps: [{ target: { label: ["Search"] } }, { target: { label: ["#k9"] } }, { op: "WAIT" }] });
  assert.equal(d, "Chat message sending . web.whatsapp.com . Search");
});

test("thresholds order: same-meaning bar above the likely bar", () => {
  assert.ok(SAME_SKILL > LIKELY);
});

test("step keys: an op and a saved label; params, site keys and positions have none", () => {
  assert.equal(stepKeyOf({ op: "TYPE", target: { label: ["Search"] } }), "type:search");
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["{contact}"] } }), undefined);
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["#k9"] } }), undefined);
  assert.equal(stepKeyOf({ op: "CLICK", target: { label: ["button 2"] } }), undefined);
});

test("preferStep swaps the target only for an element on the page exactly once; a gate step never", () => {
  const step = { op: "TYPE", target: { role: "textbox", label: ["Search"] } };
  const prefer = { role: "textbox", label: "Search or start", score: 1 };
  const one = [{ role: "textbox", label: "Search or start" }];
  assert.deepEqual(preferStep(step, prefer, one).target?.label, ["Search or start"]);
  assert.equal(preferStep(step, prefer, [...one, ...one]), step, "two matches: not chosen");
  assert.equal(preferStep(step, prefer, []), step);
  assert.equal(preferStep({ ...step, gate: "SUBMIT" }, prefer, one).target?.label[0], "Search");
  assert.ok(targetOnPage(step, [{ role: "textbox", label: " search " }]));
  assert.ok(!targetOnPage(step, [{ role: "button", label: "Search" }]));
});
