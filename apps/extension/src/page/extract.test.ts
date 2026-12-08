// Feature #7: the content-script handler of data extraction, on jsdom (loaded from the web app's dependencies).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { JSDOM } = createRequire(new URL("../../../web/package.json", import.meta.url))("jsdom") as { JSDOM: new (html: string, o?: object) => { window: object } };
const dom = new JSDOM("<!doctype html><body></body>", { pretendToBeVisual: true, url: "https://portal.example/invoices?page=1" });
const w = dom.window as Record<string, unknown>;
for (const k of ["window", "document", "MutationObserver", "location", "HTMLElement", "Element", "Node", "getComputedStyle"]) {
  if (w[k] !== undefined) Object.defineProperty(globalThis, k, { value: w[k], configurable: true, writable: true });
}
// jsdom has no layout: every element would count as "not rendered". Give each one a box.
(w.Element as { prototype: { getClientRects(): unknown[] } }).prototype.getClientRects = () => [{}];
Object.defineProperty(globalThis, "chrome", { value: { runtime: { id: "me" } }, configurable: true, writable: true });
const { onExtractMessage } = await import("./extract.ts");
const { zExtractionMap } = await import("@orchesh/shared");

const OWN = { id: "me" } as chrome.runtime.MessageSender;
const call = (msg: unknown, sender: chrome.runtime.MessageSender = OWN) =>
  new Promise<unknown>((res) => { if (!onExtractMessage(msg, sender, res as never)) res("not-handled"); });

const map = zExtractionMap.parse({
  v: 1,
  source: { kind: "table", headers: ["Ref", "Total"], index: 0 },
  columns: [{ header: "Total", field: "total", type: "number" }, { header: "Ref", field: "ref", type: "id" }],
  pagination: { next: { role: "button", label: "Next page" }, max_pages: 3 },
  format: "csv",
});
const PAGE = `<h1>Invoices</h1><table><tr><th>Ref</th><th>Total</th></tr><tr><td>R-1</td><td>10</td></tr><tr><td>R-2</td><td>20</td></tr></table><button id="n">Next page</button><button>Pay now</button>`;
const set = (html: string) => { document.body.innerHTML = html; };

test("scan: structure with labels and shapes, no cell value", async () => {
  set(PAGE);
  const r = (await call({ type: "extract_scan" })) as { ok: boolean; structure: { url_path: string; sources: { headers: string[] }[] } };
  assert.equal(r.ok, true);
  assert.deepEqual(r.structure.sources[0]!.headers, ["Ref", "Total"]);
  assert.equal(r.structure.url_path, "/invoices");
  const json = JSON.stringify(r);
  for (const v of ["R-1", "R-2"]) assert.ok(!json.includes(v));
});

test("read: values by the map, next enabled", async () => {
  set(PAGE);
  const r = (await call({ type: "extract_read", map })) as { ok: boolean; result: { rows: string[][]; next: string } };
  assert.deepEqual(r.result.rows, [["10", "R-1"], ["20", "R-2"]]);
  assert.equal(r.result.next, "enabled");
});

test("next: clicks the mapped control, never a gate control", async () => {
  set(PAGE);
  let clicks = 0;
  let paid = 0;
  document.getElementById("n")!.addEventListener("click", () => clicks++);
  document.querySelectorAll("button")[1]!.addEventListener("click", () => paid++);
  assert.deepEqual(await call({ type: "extract_next", map }), { ok: true, clicked: true });
  await new Promise((r) => setTimeout(r, 5)); // the click runs after the reply
  assert.equal(clicks, 1);
  const pay = zExtractionMap.parse({ ...map, pagination: { next: { role: "button", label: "Pay now" }, max_pages: 3 } });
  assert.deepEqual(await call({ type: "extract_next", map: pay }), { ok: true, clicked: false });
  assert.equal(paid, 0);
});

test("next: the reply is sent before the click (a navigating link must not lose it)", async () => {
  set(PAGE);
  const order: string[] = [];
  document.getElementById("n")!.addEventListener("click", () => order.push("click"));
  const reply = await new Promise<unknown>((res) => {
    onExtractMessage({ type: "extract_next", map }, OWN, (r) => { order.push("reply"); res(r); });
  });
  assert.deepEqual(reply, { ok: true, clicked: true });
  assert.deepEqual(order, ["reply"]); // the click has not run yet when the reply is out
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(order, ["reply", "click"]);
});

test("next: a disabled or absent control is not clicked", async () => {
  set('<button id="n" disabled>Next page</button>');
  assert.deepEqual(await call({ type: "extract_next", map }), { ok: true, clicked: false });
  set("<p>nothing</p>");
  assert.deepEqual(await call({ type: "extract_next", map }), { ok: true, clicked: false });
});

test("bad request, foreign sender and other messages", async () => {
  assert.deepEqual(await call({ type: "extract_read", map: { v: 1 } }), { ok: false, error: "bad_request" });
  assert.deepEqual(await call({ type: "extract_scan", extra: 1 }), { ok: false, error: "bad_request" });
  assert.equal(await call({ type: "extract_scan" }, { id: "other" } as chrome.runtime.MessageSender), "not-handled");
  assert.equal(await call({ type: "extract_scan" }, { id: "me", tab: {} } as chrome.runtime.MessageSender), "not-handled");
  assert.equal(await call({ type: "snapshot" }), "not-handled");
});

test("a page with no mapped source reads ok:false no_source with no page text", async () => {
  set("<p>SECRETWORDS</p>");
  const r = await call({ type: "extract_read", map });
  assert.equal((r as { result: { error: string } }).result.error, "no_source");
  assert.ok(!JSON.stringify(r).includes("SECRETWORDS"));
});
