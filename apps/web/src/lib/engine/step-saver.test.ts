// Tests for the "did the click work" check of the training loop, on hand-made snapshots: no browser, no DB.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Check } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { clickEffect, expectPasses, labelsOf } from "./step-saver";

const snap = (page_sig: string, url_path: string, els: Omit<SnapEl, "id">[], text_hashes: string[] = []): Snapshot =>
  ({ page_sig, url_path, els: els.map((e, id) => ({ id, ...e })), text_hashes });

const HOME: Omit<SnapEl, "id">[] = [
  { role: "combobox", label: "Search", state: "filled" },
  { role: "button", label: "Search" },
  { role: "text", label: "Try searching to get started" },
];
const home = snap("aaaa", "/", HOME);

const check = (c: Partial<Check> = {}): Check => ({
  before_epoch: 1, page_changed: false, url_changed: false, target_after: 1, errors_before: 0, errors_after: 0, new_error: false, ...c,
});

test("a click that changed nothing on the page had no effect", () => {
  assert.equal(clickEffect(home, snap("aaaa", "/", HOME), check()), "none");
});

test("a new address over the same page content is not settled (the route changed, the page did not yet)", () => {
  assert.equal(clickEffect(home, snap("bbbb", "/results", HOME), check({ page_changed: true, url_changed: true })), "unsettled");
});

test("a new address with new content is a real move", () => {
  const results = snap("cccc", "/results", [...HOME.slice(0, 2), { role: "link", shape: { len: 40, digits: false } }]);
  assert.equal(clickEffect(home, results, check({ page_changed: true, url_changed: true })), "changed");
});

test("a single-page app that changes its content on the same address is a real change", () => {
  const dialog = snap("dddd", "/", [...HOME, { role: "button", label: "Close", layer: true }]);
  assert.equal(clickEffect(home, dialog, check({ page_changed: true })), "changed");
});

test("a state change (a ticked box), changed text or a target that left the page is a change", () => {
  const box = (state: "empty" | "filled") => snap("eeee", "/", [{ role: "checkbox", label: "I agree", state }]);
  assert.equal(clickEffect(box("empty"), box("filled"), check({ target_after: 0 })), "changed");
  assert.equal(clickEffect(snap("aaaa", "/", HOME, ["01"]), snap("aaaa", "/", HOME, ["02"]), check()), "changed");
  assert.equal(clickEffect(home, snap("aaaa", "/", HOME), check({ target_after: null })), "changed");
});

test("no before snapshot: nothing to compare with, so no verdict against the click", () => {
  assert.equal(clickEffect(undefined, home, check()), "changed");
});

test("a CLICK passes only on a visible effect", () => {
  assert.equal(expectPasses("CLICK", true, check(), undefined, "changed").pass, true);
  assert.equal(expectPasses("CLICK", true, check(), undefined, "none").pass, false);
  assert.equal(expectPasses("CLICK", true, check({ page_changed: true, url_changed: true }), undefined, "unsettled").pass, false);
  assert.equal(expectPasses("CLICK", true, check({ new_error: true }), undefined, "changed").pass, false);
  assert.equal(expectPasses("CLICK", true, check({ new_error: true, page_changed: true }), undefined, "changed").pass, true);
});

test("TYPE is judged as before", () => {
  assert.equal(expectPasses("TYPE", true, check({ state_after: "filled" })).pass, true);
  assert.equal(expectPasses("TYPE", true, check({ state_after: "empty" })).pass, false);
});

const FORM: Omit<SnapEl, "id">[] = [{ role: "button", label: "Back" }, { role: "button", label: "Help" }];

test("an unlabeled button with a stable key is saved as #<key>, not by its position", () => {
  const page = snap("ffff", "/form", [...FORM, { role: "button", key: "submitBtn" }]);
  assert.deepEqual(labelsOf(page, page.els[2]), ["#submitBtn"]);
});

test("an unlabeled button with no key still gets the positional label", () => {
  const page = snap("ffff", "/form", [...FORM, { role: "button" }]);
  assert.deepEqual(labelsOf(page, page.els[2]), ["button 3"]);
});
