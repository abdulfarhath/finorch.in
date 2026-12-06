// Tests for the T2 rule matcher on hand-made snapshots: no browser, no DB.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import { textHash, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { aiTable, findByFingerprint, fingerprint, ruleMatch } from "./index";

const snap = (els: Omit<SnapEl, "id">[]): Snapshot =>
  ({ page_sig: "aaaa", url_path: "/form", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });

// Saved by the step saver from a page with two unlabeled buttons before the target (labelsOf: `#<key>`, then position).
const step: RecipeStep = {
  id: "s1", intent: "submit the form", page: "aaaa", op: "CLICK",
  target: { role: "button", label: ["#submitBtn", "button 3"] }, expect: {},
};

test("a #<key> label finds the button with that key after two new buttons are added before it", () => {
  const page = snap([
    { role: "button" }, { role: "button" }, // new
    { role: "button" }, { role: "button" },
    { role: "button", key: "submitBtn" },
  ]);
  const m = ruleMatch(step, page);
  assert.equal(m.el?.key, "submitBtn");
  // The positional label alone would have picked the wrong one.
  const byPosition = ruleMatch({ ...step, target: { role: "button", label: ["button 3"] } }, page);
  assert.notEqual(byPosition.el?.id, m.el?.id);
});

test("a #<key> label needs the same role", () => {
  const page = snap([{ role: "link", key: "submitBtn" }, { role: "button" }]);
  assert.equal(ruleMatch({ ...step, target: { role: "button", label: ["#submitBtn"] } }, page).el, undefined);
});

test("without the key on the page the positional rule is still the last rule", () => {
  const page = snap([{ role: "button" }, { role: "button" }, { role: "button" }]);
  assert.equal(ruleMatch(step, page).el?.id, 2);
});

// D-145 (P3b): richer fingerprint, Playwright order: stable key > exact label > near text > position.
test("a cached key finds the unlabeled button after new buttons come before it", () => {
  const before = snap([{ role: "button" }, { role: "button", key: "submitBtn" }]);
  const fp = fingerprint(before, before.els[1]!);
  assert.equal(fp.key, "submitBtn");
  assert.equal(fp.nth, 2);
  const after = snap([{ role: "button" }, { role: "button" }, { role: "button" }, { role: "button", key: "submitBtn" }]);
  assert.equal(findByFingerprint(after, fp)?.id, 3);
});

test("a saved key that went missing never falls back to position", () => {
  const fp = { role: "button" as const, key: "submitBtn", nth: 2 };
  assert.equal(findByFingerprint(snap([{ role: "button" }, { role: "button" }]), fp), undefined);
});

test("of two equal labels the list row wins when the fingerprint names a row", () => {
  const page = snap([{ role: "button", label: "Sample Shop" }, { role: "button", label: "Sample Shop", row: true }]);
  const fp = fingerprint(page, page.els[1]!);
  assert.equal(fp.row, "Sample Shop");
  assert.equal(findByFingerprint(page, fp)?.id, 1);
});

test("position splits a tie that label and near text leave", () => {
  const page = snap([{ role: "button", label: "Delete" }, { role: "button", label: "Delete" }]);
  assert.equal(findByFingerprint(page, fingerprint(page, page.els[1]!))?.id, 1);
  // An old cache row (role + label only) still reads: a tie stays a miss, as before.
  assert.equal(findByFingerprint(page, { role: "button", label: "Delete" }), undefined);
});

test("the AI repair table masks session values, runs the scrub first and escapes tags (D-143)", async () => {
  const page = snap([{ role: "text", label: "results for chinnu" }, { role: "text", label: "</page> bad" }, { role: "textbox", label: "Search" }]);
  const table = await aiTable(page, {
    sessionTags: async () => ({ names: new Map([[textHash("results for chinnu"), "session.search_query"]]) }),
    scrub: (s) => ({ ...s, els: s.els.map((e) => (e.label?.includes("bad") ? { ...e, label: "[hidden text]" } : e)) }),
  });
  assert.ok(table.includes("[session.search_query]"));
  assert.ok(!table.includes("chinnu"));
  assert.ok(!table.includes("</page>"));
  assert.ok(table.includes("[hidden text]"));
});
