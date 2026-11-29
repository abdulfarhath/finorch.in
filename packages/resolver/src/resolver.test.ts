// Tests for the T2 rule matcher on hand-made snapshots: no browser, no DB.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { RecipeStep } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { ruleMatch } from "./index";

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
