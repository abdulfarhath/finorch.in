// Page reader for data extraction (feature #7): structure scan (value-blind, R3) and cell reading (code only, R2).
// Real DOM through jsdom (the one the web app already installs), no browser needed.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { zExtractionMap, zPageStructure, zReadResult, type ExtractionMap } from "@orchesh/shared";
import type { DomLike } from "./dom.ts";
import { findNext, findSource, readSource, scanStructure, isNumeric, isDateShape } from "./tables.ts";

const { JSDOM } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { body: unknown } } };
};
const body = (html: string) => new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as unknown as DomLike;

const mk = (o: Partial<ExtractionMap> & Pick<ExtractionMap, "columns">): ExtractionMap =>
  zExtractionMap.parse({
    v: 1,
    source: { kind: "table", headers: o.columns.map((c) => c.header), index: 0, ...o.source },
    format: "csv",
    ...o,
  });
const col = (header: string, field: string, type: "text" | "number" | "money" | "percent" | "date" | "id" = "text") => ({ header, field, type });

const INVOICES = `
<h2>Open invoices</h2>
<table aria-label="Open invoices"><thead><tr><th>Invoice</th><th>Date</th><th>Amount</th></tr></thead><tbody>
<tr><td>INV7781</td><td>12/01/2026</td><td>₹1,200.50</td></tr>
<tr><td>INV7782</td><td>13 Jan 2026</td><td>(300.00)</td></tr>
<tr><td>INV7783</td><td></td><td>77</td></tr>
</tbody></table>`;

test("thead table: headers, caption from aria-label, shapes", () => {
  const st = scanStructure(body(INVOICES), { url_path: "/inv" });
  zPageStructure.parse(st);
  assert.equal(st.sources.length, 1);
  const s = st.sources[0]!;
  assert.deepEqual(s.headers, ["Invoice", "Date", "Amount"]);
  assert.equal(s.caption, "Open invoices");
  assert.equal(s.rows, 3);
  assert.equal(s.kind, "table");
  assert.equal(s.shapes[0]!.id, 3);
  assert.equal(s.shapes[1]!.date, 2);
  assert.equal(s.shapes[1]!.empty, 1);
  assert.equal(s.shapes[2]!.num, 3);
});

test("no cell value appears anywhere in the structure (R3)", () => {
  const html = `${INVOICES}<table><caption>Items</caption><tr><th>Name</th><th>Qty</th></tr><tr><td>Zebra pen</td><td>4242</td></tr></table>`;
  const json = JSON.stringify(scanStructure(body(html)));
  for (const v of ["INV7781", "INV7782", "INV7783", "12/01/2026", "13 Jan 2026", "₹1,200.50", "(300.00)", "Zebra pen", "4242"]) {
    assert.ok(!json.includes(v), `value leaked: ${v}`);
  }
});

test("th-first-row table without thead", () => {
  const st = scanStructure(body("<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x</td></tr><tr><td>2</td><td>y</td></tr></table>"));
  assert.deepEqual(st.sources[0]!.headers, ["A", "B"]);
  assert.equal(st.sources[0]!.rows, 2);
});

test("ARIA grid", () => {
  const st = scanStructure(body(`<div role="grid" aria-label="Orders"><div role="row"><span role="columnheader">Ref</span><span role="columnheader">Total</span></div>
    <div role="row"><span role="gridcell">A1</span><span role="gridcell">10</span></div><div role="row"><span role="gridcell">A2</span><span role="gridcell">20</span></div></div>`));
  const s = st.sources[0]!;
  assert.deepEqual(s.headers, ["Ref", "Total"]);
  assert.equal(s.caption, "Orders");
  assert.equal(s.rows, 2);
  assert.equal(s.shapes[1]!.num, 2);
});

test("dl fields and 2-column th/td fields", () => {
  const st = scanStructure(body(`<dl><dt>Legal name</dt><dd>Acme Traders</dd><dt>Status</dt><dd>Active</dd></dl>
    <table><tr><th scope="row">Filed on</th><td>01/02/2026</td></tr><tr><th scope="row">Mode</th><td>Online</td></tr></table>`));
  assert.equal(st.sources.length, 2);
  assert.equal(st.sources[0]!.kind, "fields");
  assert.deepEqual(st.sources[0]!.headers, ["Legal name", "Status"]);
  assert.deepEqual(st.sources[1]!.headers, ["Filed on", "Mode"]);
  assert.equal(st.sources[1]!.shapes[0]!.date, 1);
  const r = readSource(body(`<dl><dt>Legal name</dt><dd>Acme Traders</dd><dt>Status</dt><dd>Active</dd></dl>`), mk({ source: { kind: "fields", headers: ["Legal name", "Status"], index: 0 }, columns: [col("Status", "status"), col("Legal name", "name")] }));
  assert.deepEqual(r.rows, [["Active", "Acme Traders"]]);
});

test("list: labelled items by label+sibling, and free text gives #1", () => {
  const html = `<ul><li><label>Party</label><b>Acme</b><label>Due</label><b>500</b></li><li><label>Party</label><b>Beta</b><label>Due</label><b>700</b></li></ul>
    <ul><li><label>City</label><b>Pune</b></li><li><label>City</label><b>Agra</b></li></ul>
    <ul><li>just words</li><li>more words</li></ul>`;
  const st = scanStructure(body(html));
  assert.deepEqual(st.sources.map((s) => s.headers), [["Party", "Due"], ["City"], ["#1"]]);
  assert.ok(st.sources.every((s) => s.kind === "list" && s.rows === 2));
  const r = readSource(body(html), mk({ source: { kind: "list", headers: ["Party", "Due"], index: 0 }, columns: [col("Due", "due", "number"), col("Party", "party")] }));
  assert.deepEqual(r.rows, [["500", "Acme"], ["700", "Beta"]]);
});

test("a header that looks like a value becomes #n", () => {
  const st = scanStructure(body("<table><tr><th>ABCDE1234F</th><th>Name</th><th>9876543210</th></tr><tr><td>a</td><td>b</td><td>c</td></tr></table>"));
  assert.deepEqual(st.sources[0]!.headers, ["#1", "Name", "#3"]);
});

test("a caption that looks like a value is dropped", () => {
  const st = scanStructure(body("<table><caption>ABCDE1234F</caption><tr><th>Name</th></tr><tr><td>b</td></tr></table>"));
  assert.equal(st.sources[0]!.caption, undefined);
});

test("readSource maps by header, not by position (page columns in another order)", () => {
  const r = readSource(body(INVOICES), mk({ columns: [col("Amount", "amount", "money"), col("Invoice", "invoice", "id")] }));
  zReadResult.parse(r);
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.rows[0], ["₹1,200.50", "INV7781"]);
  assert.equal(r.rows.length, 3);
});

test("missing header: ok with empty cells and `missing` filled; no source: ok false", () => {
  const r = readSource(body(INVOICES), mk({ source: { kind: "table", headers: ["Invoice", "Date", "Amount"], index: 0 }, columns: [col("Invoice", "invoice"), col("Gone", "gone")] }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.missing, ["Gone"]);
  assert.equal(r.rows[0]![1], "");
  const none = readSource(body("<p>nothing</p>"), mk({ columns: [col("Invoice", "invoice")] }));
  assert.equal(none.ok, false);
  assert.equal(none.error, "no_source");
});

test("header match is exact on normalized text: no synonyms", () => {
  const r = readSource(body(INVOICES), mk({ source: { kind: "table", headers: ["Invoice", "Date", "Amount"], index: 0 }, columns: [col("amount ", "a"), col("Total", "t")] }));
  assert.deepEqual(r.missing, ["Total"]);
  assert.equal(r.rows[0]![0], "₹1,200.50");
});

test("source is found by header overlap, not by position", () => {
  const html = `<table><tr><th>Foo</th><th>Bar</th></tr><tr><td>1</td><td>2</td></tr></table>${INVOICES}`;
  const map = mk({ source: { kind: "table", headers: ["Invoice", "Date", "Amount"], index: 0 }, columns: [col("Invoice", "invoice")] });
  const st = scanStructure(body(html));
  assert.equal(findSource(st.sources, map)?.index, 1);
  assert.deepEqual(readSource(body(html), map).rows.map((r) => r[0]), ["INV7781", "INV7782", "INV7783"]);
  // half of the headers must match
  const weak = mk({ source: { kind: "table", headers: ["Invoice", "X", "Y", "Z"], index: 0 }, columns: [col("Invoice", "invoice")] });
  assert.equal(findSource(st.sources, weak), undefined);
});

test("ties go to the caption, then to the nearest index", () => {
  const t = (cap: string) => `<table aria-label="${cap}"><tr><th>K</th></tr><tr><td>${cap}</td></tr></table>`;
  const html = t("First") + t("Second");
  const map = mk({ source: { kind: "table", headers: ["K"], caption: "Second", index: 0 }, columns: [col("K", "k")] });
  assert.deepEqual(readSource(body(html), map).rows, [["Second"]]);
  const byIndex = mk({ source: { kind: "table", headers: ["K"], index: 1 }, columns: [col("K", "k")] });
  assert.deepEqual(readSource(body(html), byIndex).rows, [["Second"]]);
});

test("colspan header and rowspan cell", () => {
  const html = `<table><tr><th colspan="2">Name</th><th>Qty</th></tr>
    <tr><td>Ann</td><td>Lee</td><td>1</td></tr><tr><td rowspan="2">Bob</td><td>Ray</td><td>2</td></tr><tr><td>Sam</td><td>3</td></tr></table>`;
  const map = mk({ source: { kind: "table", headers: ["Name", "Qty"], index: 0 }, columns: [col("Name", "n"), col("Qty", "q", "number")] });
  const r = readSource(body(html), map);
  assert.deepEqual(r.rows, [["Ann", "1"]].concat([["Bob", "2"], ["Bob", "3"]].map((x) => x)).map((x) => x));
});

test("rows are cut at the limit and header rows inside the body are skipped", () => {
  const rows = Array.from({ length: 12 }, (_, i) => `<tr><td>r${i}</td></tr>`).join("");
  const html = `<table><tr><th>K</th></tr>${rows}<tr><th>K</th></tr></table>`;
  const map = mk({ columns: [col("K", "k")] });
  const r = readSource(body(html), map, { maxRows: 5 });
  assert.equal(r.rows.length, 5);
  assert.equal(r.cut, true);
  const all = readSource(body(html), map);
  assert.equal(all.rows.length, 12);
  assert.equal(all.cut, undefined);
});

test("input cells read as empty (R2)", () => {
  const html = `<table><tr><th>Qty</th><th>Note</th></tr><tr><td><input value="SECRET99"></td><td>ok</td></tr>
    <tr><td><div contenteditable="true">TYPED77</div></td><td><textarea>HIDDEN55</textarea></td></tr></table>`;
  const r = readSource(body(html), mk({ source: { kind: "table", headers: ["Qty", "Note"], index: 0 }, columns: [col("Qty", "q"), col("Note", "n")] }));
  assert.deepEqual(r.rows, [["", "ok"], ["", ""]]);
  assert.ok(!JSON.stringify(scanStructure(body(html))).includes("SECRET99"));
});

test("hidden rows and hidden cells are not read", () => {
  const html = `<table><tr><th>K</th></tr><tr><td>shown</td></tr><tr hidden><td>gone</td></tr><tr class="x"><td>gone2</td></tr></table>`;
  const r = readSource(body(html), mk({ columns: [col("K", "k")] }), {
    isHidden: (n) => (n as unknown as { className?: string }).className === "x",
  });
  assert.deepEqual(r.rows, [["shown"]]);
});

const PAGER = (next: string) => `<table><tr><th>K</th></tr><tr><td>a</td></tr></table>${next}`;
const pmap = (label: string, role: "button" | "link" = "button") =>
  mk({ columns: [col("K", "k")], pagination: { next: { role, label }, max_pages: 5 } });

test("next control: enabled, disabled, absent", () => {
  const en = body(PAGER("<button>Next page</button>"));
  assert.equal(readSource(en, pmap("Next page")).next, "enabled");
  assert.ok(findNext(en, pmap("Next page")));
  const dis = body(PAGER('<button disabled>Next page</button>'));
  assert.equal(readSource(dis, pmap("Next page")).next, "disabled");
  assert.equal(findNext(dis, pmap("Next page")), undefined);
  const ariaDis = body(PAGER('<a href="#" aria-disabled="true">Next page</a>'));
  assert.equal(readSource(ariaDis, pmap("Next page", "link")).next, "disabled");
  const none = body(PAGER("<button>Other</button>"));
  assert.equal(readSource(none, pmap("Next page")).next, "absent");
  assert.equal(readSource(en, mk({ columns: [col("K", "k")] })).next, "absent");
});

test("a gate control is never the next control", () => {
  const d = body(PAGER("<button>Pay now</button><button>Submit</button>"));
  assert.equal(readSource(d, pmap("Pay now")).next, "absent");
  assert.equal(findNext(d, pmap("Pay now")), undefined);
  assert.equal(findNext(d, pmap("Submit")), undefined);
});

test("page_key changes with the rows", () => {
  const a = readSource(body(INVOICES), mk({ columns: [col("Invoice", "i")] }));
  const b = readSource(body(INVOICES.replace("INV7783", "INV9999")), mk({ columns: [col("Invoice", "i")] }));
  const a2 = readSource(body(INVOICES), mk({ columns: [col("Invoice", "i")] }));
  assert.notEqual(a.page_key, b.page_key);
  assert.equal(a.page_key, a2.page_key);
});

test("controls: labels only, value-like labels dropped, deduped, disabled flagged", () => {
  const st = scanStructure(body(`<button>Next</button><button>Next</button><a href="/x">Prev</a><button disabled>Last</button><button>ABCDE1234F</button><input type="submit" value="Go"><input type="text" value="typed">`));
  assert.deepEqual(st.controls, [
    { role: "button", label: "Next" },
    { role: "link", label: "Prev" },
    { role: "button", label: "Last", disabled: true },
    { role: "button", label: "Go" },
  ]);
});

test("nested tables are their own sources", () => {
  const html = `<table><tr><th>Outer</th></tr><tr><td><table><tr><th>Inner</th></tr><tr><td>x</td></tr></table></td></tr></table>`;
  const st = scanStructure(body(html));
  assert.deepEqual(st.sources.map((s) => s.headers[0]), ["Outer", "Inner"]);
  assert.equal(st.sources[0]!.rows, 1);
});

test("number and date shapes are structural", () => {
  for (const v of ["1,23,456.70", "(300)", "12.5%", "$ 5", "-4", "1 000"]) assert.ok(isNumeric(v), v);
  for (const v of ["abc", "12/01/2026", "", "1.2.3", "--"]) assert.ok(!isNumeric(v), v);
  for (const v of ["12/01/2026", "2026-01-12", "12-01-2026", "12.01.2026", "12 Jan 2026", "12-Janvier-26", "2026-01-12T10:30:00"]) assert.ok(isDateShape(v), v);
  for (const v of ["Jan", "123456", "hello world"]) assert.ok(!isDateShape(v), v);
});

const GROUPED = `<table><thead><tr><th rowspan="2">Invoice</th><th colspan="2">Amount</th></tr><tr><th>Net</th><th>Tax</th></tr></thead>
<tbody><tr><td>Zed</td><td>100</td><td>18</td></tr><tr><td>Yak</td><td>200</td><td>36</td></tr></tbody></table>`;

test("H1 grouped multi-row headers: path of header texts, cells placed by grid position", () => {
  const st = scanStructure(body(GROUPED));
  assert.deepEqual(st.sources[0]!.headers, ["Invoice", "Amount / Net", "Amount / Tax"]);
  const map = mk({ source: { kind: "table", headers: ["Invoice", "Amount / Net", "Amount / Tax"], index: 0 }, columns: [col("Amount / Tax", "t"), col("Invoice", "i"), col("Amount / Net", "n")] });
  assert.deepEqual(readSource(body(GROUPED), map).rows, [["18", "Zed", "100"], ["36", "Yak", "200"]]);
});

test("H1 data rowspan + colspan are placed by grid position", () => {
  const html = `<table><tr><th>A</th><th>B</th><th>C</th></tr><tr><td rowspan="2">a1</td><td colspan="2">b1</td></tr><tr><td>b2</td><td>c2</td></tr></table>`;
  const map = mk({ source: { kind: "table", headers: ["A", "B", "C"], index: 0 }, columns: [col("A", "a"), col("B", "b"), col("C", "c")] });
  assert.deepEqual(readSource(body(html), map).rows, [["a1", "b1", "b1"], ["a1", "b2", "c2"]]);
});

test("H2 controls inside data rows are not listed; controls in header, caption and tfoot are", () => {
  const html = `<table><caption><a href="/c">Help</a></caption><thead><tr><th>K<button>Sort</button></th></tr></thead>
    <tbody><tr><td>x<a href="/v">View</a></td></tr><tr><td>y<button>Delete</button></td></tr></tbody>
    <tfoot><tr><td><button>More</button></td></tr></tfoot></table>`;
  const st = scanStructure(body(html));
  assert.deepEqual(st.controls.map((c) => c.label).sort(), ["Help", "More", "Sort"]);
  assert.equal(st.sources[0]!.rows, 2);
});

test("H2 a pager written as a list of links is still found", () => {
  const html = `<table><tr><th>K</th></tr><tr><td>a</td></tr></table><ul><li><a href="/p1">Previous</a></li><li><a href="/p2">Next</a></li></ul>`;
  const d = body(html);
  assert.ok(findNext(d, pmap("Next", "link")));
  assert.deepEqual(scanStructure(d).controls.map((c) => c.label), ["Previous", "Next"]);
});

test("H3 value-like captions, headers and control labels are hidden; no heading caption", () => {
  const html = `<h2>Acme Traders</h2><table aria-label="27AAPFU0939F1ZV"><tr><th>2024-01-05</th><th>Name</th><th>Q1</th><th>1,200</th></tr><tr><td>a</td><td>b</td><td>c</td><td>d</td></tr></table><button>12/01/2026</button><button>INV7781</button><button>Next</button>`;
  const st = scanStructure(body(html));
  assert.equal(st.sources[0]!.caption, undefined);
  assert.deepEqual(st.sources[0]!.headers, ["#1", "Name", "#3", "#4"]);
  assert.deepEqual(st.controls.map((c) => c.label), ["Next"]);
  assert.ok(!JSON.stringify(st).includes("Acme Traders"));
});

test("H3 list aria-label on a non-label element (avatar) is not a column label", () => {
  const html = `<ul><li><span aria-label="Priya Sharma">PS</span><b>Acme</b></li><li><span aria-label="Ravi Kumar">RK</span><b>Beta</b></li></ul>`;
  const st = scanStructure(body(html));
  assert.deepEqual(st.sources[0]!.headers, ["#1"]);
  assert.ok(!JSON.stringify(st).includes("Priya"));
});

test("H3 placeholder headers do not count when matching the source", () => {
  const html = `<table><tr><th>2024</th><th>2025</th><th>Name</th></tr><tr><td>1</td><td>2</td><td>a</td></tr></table>
    <table><tr><th>X</th><th>Y</th><th>Name</th></tr><tr><td>1</td><td>2</td><td>b</td></tr></table>`;
  const map = mk({ source: { kind: "table", headers: ["#1", "#2", "Name"], index: 0 }, columns: [col("Name", "n")] });
  // both tables match only by "Name" (1 of 1 real header); the nearest index wins, placeholders never score
  assert.deepEqual(readSource(body(html), map).rows, [["a"]]);
  const map2 = mk({ source: { kind: "table", headers: ["#1", "#2", "Name"], index: 1 }, columns: [col("Name", "n")] });
  assert.deepEqual(readSource(body(html), map2).rows, [["b"]]);
});

const TWO = `<table><tr><th>K</th></tr><tr><td>a</td></tr></table><button>Next</button>
  <table><tr><th>L</th></tr><tr><td>b</td></tr></table><button disabled>Next</button>`;
test("H4 several Next controls: the one nearest after the mapped source wins; no cap", () => {
  const m1 = mk({ source: { kind: "table", headers: ["K"], index: 0 }, columns: [col("K", "k")], pagination: { next: { role: "button", label: "Next" }, max_pages: 5 } });
  const m2 = mk({ source: { kind: "table", headers: ["L"], index: 1 }, columns: [col("L", "l")], pagination: { next: { role: "button", label: "Next" }, max_pages: 5 } });
  assert.equal(readSource(body(TWO), m1).next, "enabled");
  assert.equal(readSource(body(TWO), m2).next, "disabled");
  // 100 buttons before the pager: the cap of listed controls does not hide it
  const many = Array.from({ length: 100 }, (_, i) => `<button>Opt${String.fromCharCode(97 + (i % 26))}${"z".repeat(1 + Math.floor(i / 26))}</button>`).join("");
  const d = body(`${many}<table><tr><th>K</th></tr><tr><td>a</td></tr></table><button>Next</button>`);
  assert.ok(findNext(d, pmap("Next")));
  assert.ok(scanStructure(d).controls.length <= 80);
});

test("H4 nearest before the source is the fallback", () => {
  const d = body(`<button>Next</button><table><tr><th>K</th></tr><tr><td>a</td></tr></table>`);
  assert.equal(readSource(d, pmap("Next")).next, "enabled");
});

test("M10 tfoot rows are not data", () => {
  const html = `<table><thead><tr><th>K</th></tr></thead><tbody><tr><td>a</td></tr><tr><td>b</td></tr></tbody><tfoot><tr><td>Total</td></tr></tfoot></table>`;
  assert.deepEqual(readSource(body(html), mk({ columns: [col("K", "k")] })).rows, [["a"], ["b"]]);
  assert.equal(scanStructure(body(html)).sources[0]!.rows, 2);
});

test("M7 rows stop at the JSON budget and the read is cut", () => {
  const big = "x".repeat(1500);
  const rows = Array.from({ length: 2000 }, () => `<tr><td>${big}</td><td>${big}</td><td>${big}</td></tr>`).join("");
  const r = readSource(body(`<table><tr><th>K</th><th>L</th><th>M</th></tr>${rows}</table>`), mk({ columns: [col("K", "k")] }));
  assert.equal(r.cut, true);
  assert.ok(r.rows.length < 2000 && r.rows.length > 100);
});

// ── Run 3 (15 Dec, live): "githb react repo how many stars": a count beside its name is a readable fact ───────────────
import { factOf } from "./tables.ts";

/** github.com/facebook/react as run 3 saw it (signed out), trimmed: header counters, the file table, the About side bar. */
const REPO = `
<nav><a href="/facebook/react/issues">Issues <span class="Counter">910</span></a>
<a href="/facebook/react/pulls">Pull requests <span class="Counter">836</span></a></nav>
<ul class="pagehead-actions">
  <li><a href="/login" aria-label="You must be signed in to change notification settings">Notifications</a></li>
  <li><a href="/login" aria-label="You must be signed in to fork a repository">Fork <span class="Counter">51.9k</span></a></li>
  <li><a href="/login" aria-label="You must be signed in to star a repository">Star <span id="repo-stars-counter-star" aria-label="251234 users starred this repository" title="251,234" class="Counter">251k</span></a></li>
</ul>
<table aria-label="Folders and files"><thead><tr><th>Name</th><th>Last commit message</th><th>Last commit date</th></tr></thead><tbody>
<tr><td><a href="/x">.github</a></td><td>fix 2 tests</td><td>11 months ago</td></tr>
<tr><td><a href="/y">compiler</a></td><td>bump to 3 workers</td><td>9 hours ago</td></tr>
</tbody></table>
<div class="about"><h2>About</h2><p>The library for web and native user interfaces.</p>
  <div><a href="/facebook/react/stargazers"><svg></svg> <strong>251k</strong> stars</a></div>
  <div><a href="/facebook/react/watchers"><svg></svg> <strong>6.6k</strong> watching</a></div>
  <div><a href="/facebook/react/forks"><svg></svg> <strong>51.9k</strong> forks</a></div>
  <div><button type="button">Releases <span>137</span></button></div>
  <div><a href="/u/chinnu">Chinnu Kumar <span>3</span></a></div>
  <form><label>Note <input value="pay 500 now"></label></form>
</div>`;

test("run 3: the page's facts are one fields source (names + shapes for the AI, the counts read by code only)", () => {
  const st = scanStructure(body(REPO), { url_path: "/facebook/react" });
  zPageStructure.parse(st);
  const facts = st.sources.find((s) => s.kind === "fields")!;
  assert.ok(facts, `a facts source: ${JSON.stringify(st.sources.map((s) => s.headers))}`);
  assert.deepEqual(facts.headers, ["stars", "watching", "forks", "Releases"], "lower-case page wording and a button's own text; no capitalised link text, no table cell");
  assert.equal(facts.rows, 1);
  const text = JSON.stringify(st);
  for (const v of ["251k", "6.6k", "51.9k", "251234", "pay 500"]) assert.ok(!text.includes(v), `${v} never reaches the AI's structure (sources or controls)`);
  assert.ok(!JSON.stringify(st.sources).includes("Chinnu"), "a capitalised link text is no fact name");
  const map = mk({ source: { kind: "fields", headers: facts.headers, index: facts.index }, columns: [col("stars", "stars")] });
  const r = readSource(body(REPO), map);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, [["251k"]], "code reads the star count for the user");
});

test("run 3: factOf takes one count and 1-4 words of page wording", () => {
  assert.deepEqual(factOf("251k stars"), { label: "stars", value: "251k" });
  assert.deepEqual(factOf("21,853 commits"), { label: "commits", value: "21,853" });
  assert.deepEqual(factOf("Star 251k", true), { label: "Star", value: "251k" }, "a button's own text");
  assert.deepEqual(factOf("humidity 45%"), { label: "humidity", value: "45%" });
  assert.equal(factOf("Star 251k"), undefined, "a capitalised link text could be a name: not shown to the AI");
  assert.equal(factOf("Chinnu Kumar 3"), undefined);
  assert.equal(factOf("251k"), undefined, "no name");
  assert.equal(factOf("page 1 of 3"), undefined, "two numbers");
  assert.equal(factOf("mail me at a@b.co 2"), undefined, "a value-like name");
  assert.equal(factOf("x".repeat(70) + " 2"), undefined, "too long");
});

// Live run 6 (wiki-open-l1, mdn-fact; also run 5): "tell me its first sentence" / "what <dialog> is for, in one line". The answer is
// the article's opening paragraph, no table, list or count: EXTRACT found no source 3 times and the run handed the user the step.
const WIKI = `<header><h1 id="firstHeading">Charminar</h1></header>
<div class="mw-parser-output"><div class="hatnote">For other uses, see Charminar (disambiguation).</div>
<table class="infobox"><tbody><tr><th>Location</th><td>Hyderabad, Telangana, India</td></tr><tr><th>Height</th><td>56 m</td></tr></tbody></table>
<p class="mw-empty-elt"> </p>
<p>The <b>Charminar</b> (lit. 'four minarets') is a monument located in Hyderabad, Telangana, India. Constructed in 1591, it is a symbol of the city.</p>
<p>A second paragraph about its history and its place in the old city.</p></div>`;
const MDN = `<nav><p>Skip to main content and other links to many places of the site.</p></nav>
<main><article><h1>&lt;dialog&gt;: The Dialog element</h1>
<details class="baseline-indicator"><summary>Baseline Widely available</summary><div><p>This feature is well established and works across many devices and browser versions.</p></div></details>
<div class="section-content"><p>The <code>&lt;dialog&gt;</code> HTML element represents a modal or non-modal dialog box or other interactive component, such as a dismissible alert, inspector, or subwindow.</p></div>
<ul><li><p>Some list item text that is long enough to count as a paragraph here.</p></li></ul></article></main>`;

test("run 6: an article's lead paragraph is a fields source under the main heading; its text is never in the structure (R3)", () => {
  const st = scanStructure(body(WIKI), { url_path: "/wiki/Charminar" });
  zPageStructure.parse(st);
  const lead = st.sources.find((s) => s.headers.includes("Lead paragraph"));
  assert.ok(lead, JSON.stringify(st.sources.map((s) => s.headers)));
  assert.equal(lead.kind, "fields");
  assert.equal(lead.caption, "Charminar");
  assert.equal(lead.rows, 1);
  assert.ok(!JSON.stringify(st).includes("monument"), "no paragraph text in the structure");
  const r = readSource(body(WIKI), mk({ source: { kind: "fields", headers: ["Lead paragraph"], index: lead.index, caption: "Charminar" }, columns: [col("Lead paragraph", "lead")] }));
  zReadResult.parse(r);
  assert.ok(r.ok);
  assert.match(r.rows[0]![0]!, /^The Charminar \(lit\. 'four minarets'\) is a monument located in Hyderabad/);
});

test("run 6: the lead skips nav, a closed details box and list items; no h1 means no lead", () => {
  const r = readSource(body(MDN), mk({ source: { kind: "fields", headers: ["Lead paragraph"], index: 0 }, columns: [col("Lead paragraph", "lead")] }));
  assert.ok(r.ok);
  assert.match(r.rows[0]![0]!, /HTML element represents a modal or non-modal dialog box/);
  const none = scanStructure(body(`<p>A long paragraph with no main heading above it on the whole page at all.</p>`));
  assert.ok(!none.sources.some((s) => s.headers.includes("Lead paragraph")));
});

// D-pop7d (live run 7, wiktionary-meaning): en.wiktionary.org/wiki/serendipity (markup trimmed from the live page). Two lists
// of one "#1" column and no caption: the Pronunciation bullets and the Noun's numbered meanings. The map model picked the first
// ("( UK ) IPA …" was answered as the first meaning). The numbered one now says so (markup only; no heading text, H3).
const WIKTIONARY = `
<div class="mw-heading mw-heading2"><h2 id="English">English</h2><span class="mw-editsection">[<a href="/w/index.php?title=serendipity&action=edit&section=1">edit</a>]</span></div>
<div class="mw-heading mw-heading3"><h3 id="Etymology">Etymology</h3></div>
<p>Coined by English politician and writer Horace Walpole in 1754, from the Persian fairy tale The Three Princes of Serendip.</p>
<div class="mw-heading mw-heading3"><h3 id="Pronunciation">Pronunciation</h3></div>
<ul><li><span class="ib-brac">(</span><span class="ib-content"><a href="/wiki/UK">UK</a></span><span class="ib-brac">)</span> <a href="/wiki/Wiktionary:IPA">IPA</a><sup>(<a href="/wiki/Appendix:English_pronunciation">key</a>)</sup>: <span class="IPA">/ˌsɛɹ.ənˈdɪp.ɪ.ti/</span></li>
<li><span class="ib-brac">(</span><a href="/wiki/US">US</a><span class="ib-brac">)</span> <a href="/wiki/Wiktionary:IPA">IPA</a>: <span class="IPA">/ˌsɛɹ.ənˈdɪp.ə.ti/</span></li>
<li>Hyphenation: ser‧en‧dip‧i‧ty</li></ul>
<div class="mw-heading mw-heading3"><h3 id="Noun">Noun</h3></div>
<p><span class="headword-line"><strong class="Latn headword" lang="en">serendipity</strong> (<i>countable and uncountable</i>, <i>plural</i> <b><a href="/wiki/serendipities">serendipities</a></b>)</span></p>
<ol><li>An unsought, unintended, and/or <a href="/wiki/unexpected">unexpected</a>, but fortunate, discovery and/or learning experience that happens by <a href="/wiki/accident">accident</a>.</li>
<li>A <a href="/wiki/combination">combination</a> of events which have come together by <a href="/wiki/chance">chance</a> to make a surprisingly good or wonderful outcome.</li></ol>`;

test("D-pop7d: a numbered list says so (markup only); the map of that list reads the meanings, not the IPA line", () => {
  const st = scanStructure(body(WIKTIONARY), { url_path: "/wiki/serendipity" });
  zPageStructure.parse(st);
  const lists = st.sources.filter((s) => s.kind === "list");
  assert.deepEqual(lists.map((s) => [s.numbered ?? false, s.caption, s.headers, s.rows]), [[false, undefined, ["#1"], 3], [true, undefined, ["#1"], 2]]);
  assert.ok(!/Pronunciation|Noun/.test(JSON.stringify(st.sources)), "no heading text reaches the structure (H3)");
  const noun = lists[1]!;
  const r = readSource(body(WIKTIONARY), mk({ source: { kind: "list", headers: ["#1"], index: noun.index }, columns: [col("#1", "meaning")] }));
  assert.match(String(r.rows[0]?.[0] ?? ""), /^An unsought, unintended.*fortunate.*accident/);
});

// Live run 8 (docs-three-pages L1): nodejs.org/docs/latest/api/fs.html (markup trimmed from the live page; the TOC list is
// repeated to the live page's size, ~500 lists). The page's title is in <title> and an h2; the one h1 is the site name. No
// source held a title and the 30-source cap was full before facts and lead were added: EXTRACT "read the first page title"
// failed 3 times. The <title> is now a "Page title" fields source, and facts, lead and title keep their room under the cap.
const NODE_TOC = `<ul>
<li><a href=fs.html#promise-example>Promise example</a></li>
<li><a href=fs.html#callback-example>Callback example</a></li>
<li><a href=fs.html#synchronous-example>Synchronous example</a></li>
</ul>`;
const NODE_FS = `<!doctype html><html><head><title>File system | Node.js v26.15.0 Documentation</title></head><body>
<div id=column2 class=interior><ul><li><a class=nav-fs href=fs.html>File system</a></li><li><a class=nav-path href=path.html>Path</a></li><li><a class=nav-url href=url.html>URL</a></li></ul></div>
<div id=column1 data-id=fs class=interior><header class=header><div class=header-container><h1>Node.js v26.15.0 documentation</h1></div></header>
<div id=apicontent>${NODE_TOC.repeat(40)}
<section><h2>File system<span><a id=fs_file_system></a></span><span><a class=mark id=file-system href=#file-system>#</a></span></h2><div class=api_metadata><span><b>Source Code: </b><a href=https://github.com/nodejs/node/blob/main/lib/fs.js>lib/fs.js</a></span></div><div class="api_stability api_stability_2"><p><a href=documentation.html#stability-index>Stability: 2</a> - Stable</div><p>The <code>node:fs</code> module enables interacting with the file system in a
way modeled on standard POSIX functions.</section></div></div></body></html>`;

test("run 8: a page's <title> is a 'Page title' fields source that survives the source cap; its text is never in the structure", () => {
  const doc = new JSDOM(NODE_FS).window.document.body as unknown as DomLike;
  const st = scanStructure(doc, { url_path: "/docs/latest/api/fs.html" });
  zPageStructure.parse(st);
  assert.equal(st.sources.length, 30, "the cap still holds");
  const title = st.sources.find((s) => s.headers.length === 1 && s.headers[0] === "Page title");
  assert.ok(title, JSON.stringify(st.sources.map((s) => s.headers)));
  assert.equal(title.kind, "fields");
  assert.ok(st.sources.some((s) => s.headers.includes("Lead paragraph")), "the lead keeps its room too");
  assert.ok(!JSON.stringify(st).includes("File system |"), "no title text in the structure");
  const r = readSource(doc, mk({ source: { kind: "fields", headers: ["Page title"], index: title.index }, columns: [col("Page title", "title")] }));
  zReadResult.parse(r);
  assert.ok(r.ok);
  assert.equal(r.rows[0]![0], "File system | Node.js v26.15.0 Documentation");
  const none = scanStructure(body(`<p>no title here</p>`));
  assert.ok(!none.sources.some((s) => s.headers.includes("Page title")), "an empty <title> is no source");
});

// Live run 11 (ae-search, automationexercise.com/products?search=tshirt): one `div.col-sm-4` tile per product (price h2, name p,
// "Add to cart"; the same again in a hover overlay; "View Product" in a one-item list), beside the category and brand link lists.
const AE_TILE = (id: number, price: number, name: string) => `<div class="col-sm-4"><div class="product-image-wrapper"><div class="single-products">
<div class="productinfo text-center"><img src="/p/${id}" alt="ecommerce website products"><h2>Rs. ${price}</h2><p>${name}</p>
<a href="#" data-product-id="${id}" class="btn btn-default add-to-cart"><i class="fa fa-shopping-cart"></i>Add to cart</a></div>
<div class="product-overlay"><div class="overlay-content"><h2>Rs. ${price}</h2><p>${name}</p><a href="#" class="btn add-to-cart">Add to cart</a></div></div>
</div><div class="choose"><ul class="nav nav-pills"><li><a href="/product_details/${id}">View Product</a></li></ul></div></div></div>`;
const AE_NAMES = ["Men Tshirt", "Pure Cotton V-Neck T-Shirt", "Green Side Placket Detail T-Shirt", "Premium Polo T-Shirts"];
const AE_PAGE = `<div class="left-sidebar"><h2>Category</h2><div class="panel-body"><ul><li><a href="/c/1">Dress</a></li><li><a href="/c/2">Tops</a></li></ul></div>
<h2>Brands</h2><ul class="nav nav-pills nav-stacked">${["Polo", "H&M", "Madame", "Biba", "Babyhug"].map((b, i) => `<li><a href="/b/${i}"><span class="pull-right">(${i + 3})</span>${b}</a></li>`).join("")}</ul></div>
<div class="features_items"><h2 class="title text-center">Searched Products</h2>${AE_NAMES.map((n, i) => AE_TILE(i + 2, 400 + i * 100, n)).join("")}</div>`;

test("live run 11: a product tile grid (no list in the markup) is a tiles list: a row per tile, a column per text place, no copy, no value in the structure", () => {
  const root = body(AE_PAGE);
  const st = zPageStructure.parse(scanStructure(root));
  const tiles = st.sources.filter((s) => s.tiles);
  assert.equal(tiles.length, 1, JSON.stringify(st.sources));
  const t = tiles[0]!;
  assert.equal(t.kind, "list");
  assert.equal(t.caption, "Searched Products");
  assert.equal(t.rows, 4);
  assert.deepEqual(t.headers, ["#1", "#2"], "price and name; the hover overlay's copy is dropped; links are no data");
  assert.ok(t.shapes[1]!.len[1] > t.shapes[0]!.len[1], "the name column has the longest text");
  const text = JSON.stringify(st);
  for (const n of AE_NAMES) assert.ok(!text.includes(n), `no product name in the structure: ${n}`);
  assert.ok(!st.controls.some((c) => /add to cart|view product/i.test(c.label)), "a tile's own links are row actions, not page controls");
  const map = mk({ source: { kind: "list", headers: ["#1", "#2"], caption: "Searched Products", index: t.index }, columns: [col("#2", "name")] });
  const r = zReadResult.parse(readSource(root, map));
  assert.deepEqual(r.rows.map((x) => x[0]), AE_NAMES);
});

test("live run 11: two or three look-alike siblings, layout columns of another shape, and a list's own items are no tiles", () => {
  const two = body(`<div><div class="c"><p>Alpha one</p></div><div class="c"><p>Beta two</p></div></div>`);
  assert.equal(scanStructure(two).sources.filter((s) => s.tiles).length, 0, "fewer than 3 tiles");
  const mixed = body(`<div class="row"><div class="col"><h3>About</h3><p>We sell shirts</p></div><div class="col"><p>Contact</p></div><div class="col"><span>Follow</span><em>us</em></div></div>`);
  assert.equal(scanStructure(mixed).sources.filter((s) => s.tiles).length, 0, "columns of different shapes");
  const list = body(`<ul><li><div class="c"><p>a1</p></div></li><li><div class="c"><p>a2</p></div></li><li><div class="c"><p>a3</p></div></li></ul>`);
  assert.equal(scanStructure(list).sources.filter((s) => s.tiles).length, 0, "a list is read as a list");
});

// Live run 12 (weather-hyderabad): weather.com's page is mostly menus (nav, location, news and footer link lists) before its
// forecast. In document order they filled the 30-source cap, the forecast never reached the map AI, and it answered that no
// source held the temperature. Menus now yield first when the cap is full; the forecast is seen and read.
test("live run 12: link menus never crowd a page's data source out of the cap", () => {
  const menus = Array.from({ length: 34 }, (_, i) => `<nav><ul><li><a href="/a${i}">Today</a></li><li><a href="/b${i}">Hourly</a></li><li><a href="/c${i}">10 Day</a></li></ul></nav>`).join("");
  const forecast = `<section><h2>Daily Forecast</h2><table><thead><tr><th>Time</th><th>Sky condition</th><th>Temperature</th><th>Humidity</th></tr></thead>
<tbody><tr><td>Now</td><td>Mist</td><td>74°</td><td>70%</td></tr><tr><td>10 am</td><td>Mostly Cloudy</td><td>78°</td><td>65%</td></tr></tbody></table></section>`;
  const page = body(`${menus}${forecast}<footer><ul><li><a href="/x">Feedback</a></li><li><a href="/y">Careers</a></li></ul></footer>`);
  const st = scanStructure(page, { url_path: "/in/telangana/city/hyderabad/hourbyhour/day-1" });
  zPageStructure.parse(st);
  assert.equal(st.sources.length, 30, "the cap holds");
  const t = st.sources.find((s) => s.kind === "table");
  assert.ok(t, "the forecast table is a source");
  assert.deepEqual(t.headers, ["Time", "Sky condition", "Temperature", "Humidity"]);
  assert.deepEqual(st.sources.map((s) => s.index), st.sources.map((_, i) => i), "indices in order");
  const map = mk({ source: { kind: "table", headers: t.headers, index: t.index }, columns: [col("Temperature", "temperature")], pick: { header: "Temperature", want: "first" } });
  const r = readSource(page, map);
  assert.equal(r.ok, true);
  assert.equal(r.rows[0]?.[0], "74°", "code reads the same source back by its index");
  // A page under the cap keeps every source as before (menus included), in document order.
  const small = scanStructure(body(`${menus.slice(0, menus.indexOf("</nav>") + 6)}${forecast}`), {});
  assert.deepEqual(small.sources.map((s) => s.kind), ["list", "table"]);
});

// ── Live run 13 (weather-hyderabad): the temperature stood alone ("77°") or beside capitalised page words ("Feels Like 77°") ──
import { loneReadingOf } from "./tables.ts";

/** weather.com/…/today/… as run 13 saw it, trimmed: the current conditions card and today's outlook. */
const WEATHER = `
<main><section><div><h1>Hyderabad Weather</h1><span>As of 10:39 am GMT+5:30</span></div>
<div><span data-testid="TemperatureValue">77°</span><div>Mist</div></div>
<div><span>Feels Like</span> <span>77°</span></div>
<div><span>High <span>84°</span></span> | <span>Low <span>64°</span></span></div>
<ol><li>Now</li></ol><div><span>79°</span></div>
<div>Chance of Rain <span>0%</span></div></section>
<section><h2>Today's Outlook</h2><p>Today's high temperature will be the same as yesterday's.</p></section>
<div><a href="/u/asha">Asha Rao <span>3</span></a></div></main>`;

test("live run 13: a reading with a unit is a fact, alone or beside capitalised page words; its value keeps the unit", () => {
  assert.deepEqual(factOf("Feels Like 77°"), { label: "Feels Like", value: "77°" });
  assert.deepEqual(factOf("Humidity 62%"), { label: "Humidity", value: "62%" });
  assert.equal(factOf("Asha Rao 3"), undefined, "a capitalised name beside a plain count is still no fact");
  assert.equal(factOf("Asha Rao ₹500"), undefined, "nor beside money");
  assert.deepEqual(loneReadingOf("77°"), { label: "Reading shown alone (°)", value: "77°" });
  assert.deepEqual(loneReadingOf("-3°C"), { label: "Reading shown alone (°)", value: "-3°C" });
  assert.equal(loneReadingOf("77"), undefined, "a bare number has no unit");
  assert.equal(loneReadingOf("₹500"), undefined);
  const st = scanStructure(body(WEATHER), { url_path: "/weather/today/l/hyderabad" });
  zPageStructure.parse(st);
  const facts = st.sources.find((s) => s.kind === "fields" && s.headers.includes("Feels Like"));
  assert.ok(facts, `a facts source: ${JSON.stringify(st.sources.map((s) => s.headers))}`);
  assert.deepEqual(facts.headers, ["Reading shown alone (°)", "Feels Like", "High", "Low", "Reading shown alone (°) (2)", "Chance of Rain"]);
  assert.equal(factOf("77° Mist"), undefined, "a capitalised word after the reading is no name for it");
  const text = JSON.stringify(st);
  for (const v of ["77°", "84°", "64°", "Asha"]) assert.ok(!text.includes(v), `${v} never reaches the AI's structure`);
  const map = mk({ source: { kind: "fields", headers: facts.headers, index: facts.index }, columns: [col("Reading shown alone (°)", "temperature")] });
  const r = readSource(body(WEATHER), map);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, [["77°"]], "code reads the temperature with its unit");
});
