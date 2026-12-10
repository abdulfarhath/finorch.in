// D-choices (incident 01a25e4a): the items of an open menu get ids (menuitemradio as radio, menuitemcheckbox as
// checkbox), named by their own text, "filled" when checked; a menu popup is a layer.
import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot, textHash, toTable } from "./core.ts";
import { fromDom, type DomLike } from "./dom.ts";

const txt = (s: string): DomLike => ({ nodeType: 3, nodeValue: s, textContent: s, childNodes: [] });
const el = (tag: string, attrs: Record<string, string> = {}, kids: DomLike[] = []): DomLike =>
  ({ nodeType: 1, nodeValue: null, textContent: null, tagName: tag.toUpperCase(), childNodes: kids, getAttribute: (a) => attrs[a] ?? null });
const snap = (root: DomLike) => snapshot(fromDom(root), { url: "https://repo.test/new" }).snapshot;

const MENU = el("body", {}, [
  el("button", { "aria-haspopup": "menu" }, [txt("Public")]),
  el("div", { role: "menu" }, [
    el("div", { role: "menuitemradio", "aria-checked": "true" }, [txt("Public")]),
    el("div", { role: "menuitemradio", "aria-checked": "false" }, [txt("Private")]),
    el("div", { role: "menuitemcheckbox", "aria-checked": "false" }, [txt("Add a README")]),
  ]),
]);

test("menuitemradio and menuitemcheckbox items get ids as radio and checkbox, named by their text", () => {
  const s = snap(MENU);
  const items = s.els.filter((e) => e.role === "radio" || e.role === "checkbox").map((e) => [e.role, e.label, e.state]);
  assert.deepEqual(items, [["radio", "Public", "filled"], ["radio", "Private", "empty"], ["checkbox", "Add a README", "empty"]]);
});

test("a role=menu popup is a layer: its items are on top of the page in the table", () => {
  const s = snap(MENU);
  assert.ok(s.els.filter((e) => e.role === "radio").every((e) => e.layer === true), "the menu items are in a layer");
  assert.equal(s.els.find((e) => e.role === "button")!.layer, undefined, "the button that opened it is not");
  assert.match(toTable(s), /\[\d+\] radio "Private"/);
});

test("a lone option (a typeahead suggestion, may echo typed text: V4) gets no id; options inside a listbox stay the listbox's", () => {
  const lone = snap(el("body", {}, [el("ul", {}, [el("li", { role: "option" }, [txt("suggestion one")])])]));
  assert.equal(lone.els.filter((e) => e.role !== "text").length, 0, "no control for a lone option");
  const list = snap(el("body", {}, [el("div", { role: "listbox", "aria-label": "Year" }, [el("div", { role: "option" }, [txt("2025-26")]), el("div", { role: "option" }, [txt("2026-27")])])]));
  assert.equal(list.els.filter((e) => e.role === "radio").length, 0, "no item ids inside a listbox");
  assert.equal(list.els[0]!.role, "combobox");
  assert.equal(list.els[0]!.opts, 2);
  assert.equal(list.els[0]!.layer, undefined, "a labelled listbox is a form field, not a popup");
});

test("an unlabelled listbox popup is a layer", () => {
  const s = snap(el("body", {}, [el("input", { role: "combobox", "aria-label": "Year" }), el("div", { role: "listbox" }, [el("div", { role: "option" }, [txt("2025-26")])])]));
  assert.equal(s.els.find((e) => e.role === "combobox" && e.label === undefined)?.layer, true);
});

test("a native radio keeps its own label and state (unchanged)", () => {
  const r = el("input", { type: "radio", "aria-label": "Q1" });
  const s = snap(el("body", {}, [r]));
  assert.deepEqual(s.els.map((e) => [e.role, e.label]), [["radio", "Q1"]]);
});

test("R3: a select's option labels reach the AI table only when they are static page text", () => {
  const sel = el("select", { "aria-label": "Client" }) as DomLike & { options: { text: string; value: string }[]; selectedIndex: number };
  sel.options = [{ text: "Acme Traders", value: "1" }, { text: "Ravi Stores", value: "2" }];
  sel.selectedIndex = -1;
  const root = el("body", {}, [sel]);
  const dyn = snapshot(fromDom(root), { url: "https://p.test/" }).snapshot;
  assert.doesNotMatch(toTable(dyn), /Acme|Ravi/, "dynamic options stay a count");
  assert.match(toTable(dyn), /opts:2/);
  const fixed = snapshot(fromDom(root), { url: "https://p.test/", staticSet: () => new Set([textHash("Acme Traders")]) }).snapshot;
  assert.match(toTable(fixed), /options=\["Acme Traders"\]/);
});
