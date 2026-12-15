// Tests for the "did the click work" check of the training loop, on hand-made snapshots: no browser, no DB.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Check } from "@orchesh/shared";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { textHash } from "@orchesh/snapshot";
import type { RecipeStep } from "@orchesh/shared";
import { collapseRepeats, checkSavedSteps, clickEffect, expectPasses, labelsOf, manualIntent, manualLabels, isSearchSubmit, isChoiceControl } from "./step-saver";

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

// R4 (M1b review, 6 Dec 2026): a step the USER records while stuck must not save the text of a session value (the
// chat row "chinnu" found by searching the typed name) in its labels or its intent.
test("manualLabels R4: a label that is a session value is dropped; the step keeps a key or position", () => {
  const values = new Set([textHash("chinnu")]);
  const isValueText = (t: string) => values.has(textHash(t));
  const chats = snap("eeee", "/", [
    { role: "combobox", label: "Search", state: "filled" },
    { role: "heading", label: "chinnu" },
    { role: "button", label: "chinnu" },
    { role: "button", label: "Ravi", key: "row-ravi" },
  ]);
  const row = chats.els[2]!;
  const r = manualLabels(chats, row, ["chinnu"], isValueText);
  assert.equal(r.echo, true);
  assert.ok(!r.labels.some((l) => l.toLowerCase().includes("chinnu")), JSON.stringify(r.labels));
  assert.deepEqual(r.labels, ["button 1"]);
  // A label with a trailing "*" or ":" is the same value.
  assert.equal(manualLabels(chats, row, ["chinnu:"], isValueText).echo, true);
  // A label that is not a value is kept as before.
  const plain = manualLabels(chats, chats.els[3]!, ["Ravi"], isValueText);
  assert.deepEqual(plain, { labels: ["Ravi"], echo: false });
  assert.deepEqual(plain.labels, labelsOf(chats, chats.els[3]!, ["Ravi"]));
});

test("manualIntent R4: an echoed label gives a neutral intent; else the old rule", () => {
  assert.equal(manualIntent({ op: "CLICK", role: "button", label: ["button 1"], echo: true }, "open the chat"), "click the button that shows a session value");
  assert.equal(manualIntent({ op: "CLICK", role: "button", label: ["New Registration"] }, "x"), "click New Registration");
  assert.equal(manualIntent({ op: "CLICK", role: "button", label: ["button 3"] }, "open the chat"), "open the chat");
  assert.equal(manualIntent({ op: "TYPE", role: "textbox", label: ["button 3"] }), "type");
});

test("D-click2: the extension's no_effect failure fails the step with plain words and is a known failure", async () => {
  const { expectPasses } = await import("./step-saver");
  const { zExecFailure } = await import("./frames");
  assert.equal(zExecFailure.safeParse("no_effect").success, true);
  const v = expectPasses("CLICK", false, undefined, "no_effect");
  assert.equal(v.pass, false);
  assert.match(v.why ?? "", /did not change after the click/);
});

// D-145 (P3d): code check of the saved steps after tidy (no AI).
const st = (id: string, op: RecipeStep["op"], role: string, label: string, more: Partial<RecipeStep> = {}): RecipeStep =>
  ({ id, intent: `${op} ${label}`, page: "p1", op, target: { role, label: [label] }, expect: { no_field_error: true }, gate: null, by: "ai", ...more });

test("checkSavedSteps: a gate control becomes a your-turn step, never an act (R4)", () => {
  const out = checkSavedSteps([st("s01", "TYPE", "textbox", "Password", { value: "session.x", by: "you" }), st("s02", "CLICK", "button", "Make Payment", { by: "you" })]);
  assert.deepEqual(out.steps.map((s) => [s.id, s.gate ?? null, s.op ?? null]), [["s01", "LOGIN", null], ["s02", "PAYMENT", null]]);
  assert.equal(out.steps.some((s) => s.value !== undefined), false);
  assert.equal(out.notes.length, 1);
});

test("checkSavedSteps: a missing expect is filled for field steps and noted for clicks", () => {
  const out = checkSavedSteps([st("s01", "TYPE", "textbox", "PIN Code", { value: "session.pin", expect: undefined }), st("s02", "CLICK", "button", "Next", { expect: {} })]);
  assert.deepEqual(out.steps[0]!.expect, { state: "filled", no_field_error: true });
  assert.deepEqual(out.steps[1]!.expect, {});
  assert.equal(out.notes.length, 2);
});

test("checkSavedSteps: an AI repeat is dropped, the user's repeat is only noted", () => {
  assert.deepEqual(checkSavedSteps([st("s01", "CLICK", "button", "Next"), st("s02", "CLICK", "button", "Next")]).steps.map((s) => s.id), ["s01"]);
  const you = checkSavedSteps([st("s01", "CLICK", "button", "Next"), st("s02", "CLICK", "button", "Next", { by: "you" })]);
  assert.deepEqual(you.steps.map((s) => s.id), ["s01", "s02"]);
  assert.equal(you.notes.length, 1);
  // A repeat that left the page first is a real second step.
  assert.equal(checkSavedSteps([st("s01", "CLICK", "button", "Next", { expect: { next_page: "p2" } }), st("s02", "CLICK", "button", "Next")]).steps.length, 2);
});

// CORE3-A2 (plan row 2): a click on a search control is done only on real evidence.
test("a search click that only closed the suggestions (the page changed, no results) is not done", () => {
  const withList = snap("aaaa", "/", [...HOME, { role: "text", label: "suggestion one" }, { role: "text", label: "suggestion two" }]);
  assert.equal(clickEffect(withList, snap("bbbb", "/", HOME), check({ page_changed: true }), { search: true }), "none");
  assert.equal(clickEffect(withList, snap("bbbb", "/", HOME), check({ page_changed: true })), "changed", "any control: the old rule");
});

test("a search click that showed two new result links is done, with no new address", () => {
  const results = snap("cccc", "/", [...HOME, { role: "link", label: "first video" }, { role: "link", label: "second video" }]);
  assert.equal(clickEffect(home, results, check({ page_changed: true }), { search: true }), "changed");
});

test("only the submit button of a search carries the search evidence rule, never the search box", () => {
  assert.equal(isSearchSubmit({ role: "button", search: true }), true);
  assert.equal(isSearchSubmit({ role: "textbox", search: true }), false, "clicking the box opens its suggestions: a normal click");
  assert.equal(isSearchSubmit({ role: "combobox", search: true }), false);
  assert.equal(isSearchSubmit({ role: "button" }), false);
  assert.equal(isSearchSubmit(undefined), false);
  // What a caller passing the flag for the box (the old rule) got: the suggestions opened, and the click counted as "none".
  const closed = snap("aaaa", "/", HOME);
  const open = snap("bbbb", "/", [...HOME, { role: "text", label: "suggestion one" }, { role: "text", label: "suggestion two" }]);
  assert.equal(clickEffect(closed, open, check({ page_changed: true }), { search: isSearchSubmit({ role: "textbox", search: true }) }), "changed");
});

test("EXT: collapseRepeats folds a repeated click but never a step in the keep set (a loop iteration, a played saved step)", () => {
  const st = (id: string) => ({ id, intent: "click send", op: "CLICK", gate: null, by: "ai", target: { role: "button", label: ["Send"] } }) as unknown as RecipeStep;
  const run = [st("s01"), st("s02"), st("s03")];
  assert.deepEqual(collapseRepeats(run).map((x) => x.id), ["s01"], "an explorer repeat folds, as before");
  assert.deepEqual(collapseRepeats(run, new Set(["s02", "s03"])).map((x) => x.id), ["s01", "s02", "s03"], "kept steps are never folded");
});

test("live run 4 (wiki-edit): a TYPE the page refused (read-only box) tells the explorer why in plain words", async () => {
  const { expectPasses: ep } = await import("./step-saver");
  assert.deepEqual(ep("TYPE", false, undefined, "no_match"), { pass: false, why: "the box takes no typing (it is read-only or disabled on this page)" });
  assert.deepEqual(ep("CLICK", false, undefined, "no_match"), { pass: false, why: "no match" }, "other ops keep the plain failure");
});

test("live run 6: a radio or checkbox click passes on its own state change (no open_item check for a choice)", () => {
  assert.equal(isChoiceControl("radio"), true);
  assert.equal(isChoiceControl("checkbox"), true);
  for (const r of ["link", "button", "text", undefined]) assert.equal(isChoiceControl(r), false, String(r));
  // httpbin's "Medium" radio: the extension's check reads the box's state before and after the click.
  const el = { id: 7, role: "radio", label: "Medium", value: "empty" } as unknown as SnapEl;
  const before = { url_path: "/forms/post", page_sig: "p", els: [el], text_hashes: [] } as unknown as Snapshot;
  const after = { ...before, els: [{ ...el, value: "filled" }] } as unknown as Snapshot;
  const check = { state_before: "empty", state_after: "filled" } as unknown as Check;
  const effect = clickEffect(before, after, check);
  assert.equal(effect, "changed");
  assert.equal(expectPasses("CLICK", true, check, undefined, effect).pass, true);
});
