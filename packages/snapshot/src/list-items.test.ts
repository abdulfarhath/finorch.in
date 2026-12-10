// Replay-lists: the value-blind list position of a link / button in a repeated sibling list (SnapEl.list / item).
import assert from "node:assert/strict";
import { test } from "node:test";
import { snapshot, toTable, type SnapNode } from "./core.ts";

const n = (tag: string, attrs: Record<string, string> = {}, children: SnapNode[] = [], text = "", label?: string): SnapNode =>
  ({ tag, attrs, text, children, ...(label !== undefined ? { label } : {}) });
const a = (title: string, cls?: string) => n("a", { href: "/w", ...(cls ? { class: cls } : {}) }, [], "", title);
const li = (cls: string, kids: SnapNode[]) => n("li", { class: cls }, kids);
const snap = (root: SnapNode) => snapshot(root, { url: "https://site.test/results?q=x" }).snapshot;

test("result items: each link gets the list key and its place among items of the same shape (ads of another shape skipped)", () => {
  const ul = n("ul", { "aria-label": "Results" }, [
    li("ad-slot", [n("span", {}, [], "Sponsored"), a("Top deals")]),
    li("result", [a("First hit")]),
    li("result", [a("Second hit")]),
    li("ad-slot", [a("Try premium")]),
  ]);
  const s = snap(n("main", {}, [n("h1", {}, [], "Results"), ul]));
  const links = s.els.filter((e) => e.role === "link");
  assert.deepEqual(links.map((e) => [e.label, e.list, e.item]), [
    ["Top deals", "ul>li.ad-slot", 0], ["First hit", "ul>li.result", 0], ["Second hit", "ul>li.result", 1], ["Try premium", "ul>li.ad-slot", 1],
  ]);
  assert.equal(s.els.find((e) => e.role === "heading")?.list, undefined, "a heading is never a list item");
});

test("table rows: the row is the item (cells of one row are not), header rows apart", () => {
  const row = (name: string) => n("tr", { class: "hit" }, [n("td", {}, [a(name)]), n("td", {}, [], "Active"), n("td", {}, [a("View")])]);
  const s = snap(n("table", {}, [n("tbody", {}, [row("ACME"), row("ZENITH")])]));
  const links = s.els.filter((e) => e.role === "link");
  assert.deepEqual(links.map((e) => [e.label, e.list, e.item]), [["ACME", "tbody>tr.hit", 0], ["View", "tbody>tr.hit", 0], ["ZENITH", "tbody>tr.hit", 1], ["View", "tbody>tr.hit", 1]]);
});

test("two lists of the same markup get distinct keys; a lone control is no item", () => {
  const list = (x: string) => n("ul", { class: "shelf" }, [li("card", [a(`${x}1`)]), li("card", [a(`${x}2`)])]);
  const s = snap(n("main", {}, [list("a"), list("b"), n("div", { class: "solo" }, [n("button", {}, [], "Next")])]));
  const keys = s.els.filter((e) => e.role === "link").map((e) => e.list);
  assert.deepEqual(keys, ["ul.shelf>li.card", "ul.shelf>li.card", "ul.shelf~2>li.card", "ul.shelf~2>li.card"]);
  assert.equal(s.els.find((e) => e.role === "button")?.list, undefined);
});

test("a list key holds markup only: no text, no id with a digit run, nothing value-like; never in the AI table or page signature", () => {
  const ul = n("ul", { id: "res-123456", class: "x" }, [li("r", [a("Husna")]), li("r", [a("Other")])]);
  const s = snap(n("main", {}, [ul]));
  const e = s.els.find((x) => x.label === "Husna")!;
  assert.equal(e.list, "ul.x>li.r", "the id with digits is left out");
  assert.doesNotMatch(toTable(s), /li\.r|ul\.x/, "the AI table never shows the list key");
  const plain = snap(n("main", {}, [n("ul", { id: "res-123456", class: "x" }, [n("li", {}, [a("Husna")]), n("li", {}, [a("Other")])])]));
  assert.equal(plain.page_sig, s.page_sig, "list markup does not change the page signature");
});

test("a secret field is never a list item", () => {
  const s = snap(n("form", {}, [n("div", { class: "f" }, [n("input", { type: "password" }, [], "", "Password")]), n("div", { class: "f" }, [n("button", {}, [], "Go")])]));
  assert.equal(s.els.find((e) => e.secret)?.list, undefined);
});

test("a list by markup with one hit left still marks its item (a search with one result)", () => {
  const s = snap(n("ul", { class: "res" }, [li("result", [a("Only hit")])]));
  assert.deepEqual(s.els.filter((e) => e.role === "link").map((e) => [e.list, e.item]), [["ul.res>li.result", 0]]);
  const plain = snap(n("div", {}, [n("div", { class: "card" }, [a("Lone")]), n("p", {}, [], "text")]));
  assert.equal(plain.els.find((e) => e.role === "link")?.list, undefined, "a plain box with one child of its shape is no list");
});
