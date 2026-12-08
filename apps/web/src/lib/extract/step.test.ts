import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ExtractionMap, ExtractPort, PageStructure, ReadResult } from "@orchesh/shared";
import { assertNoValues } from "./leak";
import { memoryFileStore, setExtractFileStore } from "./file-store";
import type { MapAsk } from "./map-ai";
import { extractOnce } from "./step";

const shape = (o: Partial<{ num: number; id: number; date: number }> = {}) => ({ n: 2, empty: 0, num: 0, date: 0, id: 0, len: [3, 9] as [number, number], ...o });
const structure = (amount = "Amount"): PageStructure => ({
  url_path: "/invoices",
  sources: [{ index: 0, kind: "table", caption: "Invoices", headers: ["Invoice No", amount], rows: 2, shapes: [shape({ id: 2 }), shape({ num: 2 })] }],
  controls: [{ role: "button", label: "Next" }],
});
const VALUES = ["INV-0001", "INV-0002", "1500.00", "99.50"];
const answer = (amount = "Amount") => ({
  v: 1, source: { kind: "table", headers: ["Invoice No", amount], index: 0 },
  columns: [{ header: "Invoice No", field: "invoice_no", type: "id" }, { header: amount, field: "amount", type: "money" }],
  pagination: { next: { role: "button", label: "Next" }, max_pages: 5 }, format: "xlsx",
});
const KEY = (n: number) => n.toString(16).padStart(16, "0");

/** A page with two pages of rows: `amount` is the header the page shows; a map header it lacks is `missing`. */
function port(amount = "Amount") {
  let page = 0;
  const reads: ExtractionMap[] = [];
  const p: ExtractPort = {
    scan: async () => structure(amount),
    read: async (m) => {
      reads.push(m);
      const missing = m.columns.map((c) => c.header).filter((h) => h !== "Invoice No" && h !== amount);
      if (missing.length) return { ok: true, missing, rows: [], next: "absent", page_key: KEY(9) } satisfies ReadResult;
      page++;
      return { ok: true, missing: [], rows: page === 1 ? [["INV-0001", "1500.00"]] : [["INV-0002", "99.50"]], next: page === 1 ? "enabled" : "disabled", page_key: KEY(page) };
    },
    next: async () => true,
  };
  return { p, reads };
}

function rig() {
  const asks: Parameters<MapAsk>[0][] = [];
  const mapAsk = (answerWith: unknown) => () => (async (r) => { asks.push(r); return { input: answerWith, turns: 1 }; }) as MapAsk;
  return { asks, mapAsk };
}
const db = (async (fn: (t: never) => Promise<unknown>) => fn(undefined as never)) as never;
const base = { db, userId: "u1", runId: "r1", sessionId: "s1", goal: "pull the invoice table" };

afterEach(() => setExtractFileStore(undefined));

test("learning: one AI map call (no value), all pages read, file stored, card has counts and a file id only", async () => {
  const store = memoryFileStore();
  setExtractFileStore(store);
  const { asks, mapAsk } = rig();
  const { p } = port();
  const r = await extractOnce({ ...base, port: p, ask: { reason: "pull the table", format: "xlsx" }, mapAsk: mapAsk(answer()) });
  assert.ok(r.ok);
  assert.equal(r.rows, 2);
  assert.equal(r.pages, 2);
  assert.equal(asks.length, 1);
  assert.deepEqual(assertNoValues([asks[0]!.system, asks[0]!.user], VALUES), []);
  const card = r.card.data as { markdown: string; extract: { fileId: string } };
  assert.deepEqual(assertNoValues([card.markdown], VALUES), []);
  assert.match(card.markdown, /Saved 2 rows from 2 pages/);
  assert.equal(card.extract.fileId, r.fileId);
  const f = await store.get("u1", r.fileId);
  assert.ok(f && f.bytes.length > 100);
});

test("replay with an unchanged page: no AI call", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const m = answer() as ExtractionMap;
  const r = await extractOnce({ ...base, port: port().p, map: m, mapAsk: mapAsk({ none_reason: "must not be asked" }) });
  assert.ok(r.ok);
  assert.equal(asks.length, 0);
  assert.equal(r.repaired, false);
});

test("replay on a changed page: one repair call with labels only; the repaired map is returned", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const { p, reads } = port("Invoice amount");
  const r = await extractOnce({ ...base, port: p, map: answer() as ExtractionMap, mapAsk: mapAsk(answer("Invoice amount")) });
  assert.ok(r.ok);
  assert.equal(asks.length, 1);
  assert.equal(asks[0]!.purpose, "repair");
  assert.ok(asks[0]!.user.includes("Invoice amount"));
  assert.deepEqual(assertNoValues([asks[0]!.user], VALUES), []);
  assert.equal(r.repaired, true);
  assert.equal(r.map.columns[1]!.header, "Invoice amount");
  assert.equal(r.map.columns[1]!.field, "amount");
  assert.equal(r.rows, 2);
  assert.equal(reads.at(-1)!.columns[1]!.header, "Invoice amount");
});

test("replay: a repair the AI cannot make fails as no_source", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const r = await extractOnce({ ...base, port: port("Totally different").p, map: answer() as ExtractionMap, mapAsk: mapAsk({ none_reason: "no such column" }) });
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.why, "no_source");
});

test("no page, and no map from the AI, are failures", async () => {
  const { mapAsk } = rig();
  const none: ExtractPort = { scan: async () => undefined, read: async () => { throw new Error("x"); }, next: async () => false };
  const a = await extractOnce({ ...base, port: none, ask: { reason: "r", format: "csv" }, mapAsk: mapAsk(answer()) });
  assert.deepEqual(a, { ok: false, why: "no_page" });
  const b = await extractOnce({ ...base, port: port().p, ask: { reason: "r", format: "csv" }, mapAsk: mapAsk({ none_reason: "no table" }) });
  assert.deepEqual(b, { ok: false, why: "map_failed" });
});

test("a bad cell is flagged in the card without its value", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const p: ExtractPort = {
    scan: async () => structure(),
    read: async () => ({ ok: true, missing: [], rows: [["INV-0001", "12O0.00"], ["INV-0002", "5.00"]], next: "absent", page_key: KEY(1) }),
    next: async () => true,
  };
  const r = await extractOnce({ ...base, port: p, ask: { reason: "r", format: "csv" }, mapAsk: mapAsk(answer()) });
  assert.ok(r.ok);
  const md = (r.card.data as { markdown: string }).markdown;
  assert.match(md, /Row 1, amount/);
  assert.ok(!md.includes("12O0"));
});

test("a next page that does not open is shown to the owner as a partial read", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const p = port().p;
  const stuck: ExtractPort = { ...p, next: async () => false };
  const r = await extractOnce({ ...base, port: stuck, map: answer() as ExtractionMap, mapAsk: mapAsk({ none_reason: "not asked" }) });
  assert.ok(r.ok);
  assert.equal(r.pages, 1);
  assert.ok(r.lines.some((l) => /only part of the table/i.test(l)), r.lines.join(" | "));
});
