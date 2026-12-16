import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ExtractionMap, ExtractPort, PageStructure, ReadResult } from "@orchesh/shared";
import { EXTRACT_TERMS, zExtractionMap } from "@orchesh/shared";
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
  // Live run 12 (weather-hyderabad): the failure says what the map saw (counts and kinds) and the map model's own reason.
  assert.deepEqual(b, { ok: false, why: "map_failed", seen: "sources 1/30 (table 1), controls 1/80; map: none (no table)" });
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

test("lost and stopped are their own failures (M1, L3): no file, no card, no map call", async () => {
  const store = memoryFileStore();
  setExtractFileStore(store);
  const { PortLost } = await import("@orchesh/shared");
  const { asks, mapAsk } = rig();
  const gone: ExtractPort = { scan: async () => { throw new PortLost(); }, read: async () => { throw new PortLost(); }, next: async () => true };
  assert.deepEqual(await extractOnce({ ...base, port: gone, map: answer() as ExtractionMap, mapAsk: mapAsk({}) }), { ok: false, why: "lost" });
  const mid: ExtractPort = { ...port().p, read: async () => { throw new PortLost(); } };
  assert.deepEqual(await extractOnce({ ...base, port: mid, map: answer() as ExtractionMap, mapAsk: mapAsk({}) }), { ok: false, why: "lost" });
  assert.deepEqual(await extractOnce({ ...base, port: port().p, alive: async () => false, map: answer() as ExtractionMap, mapAsk: mapAsk({}) }), { ok: false, why: "stopped" });
  assert.equal(asks.length, 0);
  assert.deepEqual(await store.listForRun("u1", "r1"), []);
});

test("M4: a code fit (columns moved) is by code with zero AI; a re-pointed header is by ai", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const moved: PageStructure = { ...structure(), sources: [{ ...structure().sources[0]!, headers: ["Amount", "Invoice No"], shapes: structure().sources[0]!.shapes.slice().reverse() }] };
  const m = { ...(answer() as ExtractionMap), source: { kind: "table" as const, headers: ["Invoice No", "Amount"], index: 0, caption: "Invoices" } };
  const p: ExtractPort = { ...port().p, scan: async () => moved, read: async (mm) => ({ ok: true, missing: [], rows: [mm.columns.map(() => "x")], next: "absent", page_key: KEY(5) }) };
  const a = await extractOnce({ ...base, port: p, map: m, mapAsk: mapAsk({ none_reason: "not asked" }) });
  assert.ok(a.ok && a.repaired && a.by === "code");
  assert.equal(asks.length, 0);
  const b = await extractOnce({ ...base, port: port("Invoice amount").p, map: answer() as ExtractionMap, mapAsk: mapAsk(answer("Invoice amount")) });
  assert.ok(b.ok && b.repaired && b.by === "ai");
});

test("M3: a changed table place or caption counts as repaired, with a note; a caption the map never had does not", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const m = answer() as ExtractionMap;
  const withCap = { ...m, source: { ...m.source, caption: "Invoices" } };
  const s2: PageStructure = { ...structure(), sources: [{ ...structure().sources[0]!, index: 2 }] };
  const a = await extractOnce({ ...base, port: { ...port().p, scan: async () => s2 }, map: withCap, mapAsk: mapAsk({}) });
  assert.ok(a.ok && a.repaired && a.by === "code");
  const b = await extractOnce({ ...base, port: port().p, map: m, mapAsk: mapAsk({}) }); // saved without caption, page has one
  assert.ok(b.ok && !b.repaired);
});

test("D-ext7: firstPageOnly never presses next and says the file is partial", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  let nexts = 0;
  const p = port().p;
  const r = await extractOnce({ ...base, port: { ...p, next: async () => { nexts++; return true; } }, firstPageOnly: true, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.ok(r.ok);
  assert.equal(nexts, 0);
  assert.equal(r.pages, 1);
  assert.ok(r.lines.some((l) => /only part of the table/i.test(l)));
  assert.match((r.card.data as { markdown: string }).markdown, /only read the first page/);
});

test("W6: progress keeps the first page's key; a retry that starts on a later page is flagged 'starts later'", async () => {
  setExtractFileStore(memoryFileStore());
  const { PortLost } = await import("@orchesh/shared");
  const { mapAsk } = rig();
  const progress: { firstKey?: string } = {};
  // attempt 1: page 1 is read, then the connection drops on the next click
  const first = port().p;
  const a = await extractOnce({ ...base, port: { ...first, next: async () => { throw new PortLost(); } }, progress, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.deepEqual(a, { ok: false, why: "lost" });
  assert.equal(progress.firstKey, KEY(1), "the first page's key was kept");
  // attempt 2: the tab now shows page 2 (another key): the file is flagged
  let shown = 1;
  const second: ExtractPort = { ...first, read: async (m) => { shown++; return port().p.read(m).then((r) => ({ ...r, page_key: KEY(shown), next: "disabled" as const })); } };
  const b = await extractOnce({ ...base, port: second, progress, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.ok(b.ok);
  assert.ok(b.lines.some((l) => /starts later/.test(l)), `lines: ${b.lines.join(" | ")}`);
  assert.ok(b.problems >= 1);
  assert.equal(progress.firstKey, KEY(1), "the saved first key is not replaced by the retry's");
  // attempt 3: the retry lands on page 1 again (same key): complete, no flag
  const c = await extractOnce({ ...base, port: port().p, progress, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.ok(c.ok);
  assert.ok(!c.lines.some((l) => /starts later/.test(l)));
  assert.equal(c.problems, 0);
});

test("W6: with no saved first key the first read sets it and nothing is flagged", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const progress: { firstKey?: string } = {};
  const r = await extractOnce({ ...base, port: port().p, progress, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.ok(r.ok && r.problems === 0);
  assert.equal(progress.firstKey, KEY(1));
});

test("M-b: refuse() is asked with the made map; a refused source reads nothing and stores nothing, another is allowed", async () => {
  const store = memoryFileStore();
  setExtractFileStore(store);
  const { asks, mapAsk } = rig();
  const seen: ExtractionMap[] = [];
  const { p, reads } = port();
  const no = await extractOnce({ ...base, port: p, ask: { reason: "r", format: "csv" }, mapAsk: mapAsk(answer()), refuse: (m) => { seen.push(m); return true; } });
  assert.deepEqual(no, { ok: false, why: "duplicate" });
  assert.equal(asks.length, 1, "the map was made (the source is known only then)");
  assert.equal(seen[0]!.source.caption, undefined);
  assert.deepEqual(seen[0]!.source.headers, ["Invoice No", "Amount"]);
  assert.equal(reads.length, 0, "nothing was read");
  assert.deepEqual(await store.listForRun("u1", "r1"), []);
  const yes = await extractOnce({ ...base, port: port().p, ask: { reason: "r", format: "csv" }, mapAsk: mapAsk(answer()), refuse: () => false });
  assert.ok(yes.ok);
});

test("prepare (noRepair): a map the code cannot fit asks no AI and is 'no_source'", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const r = await extractOnce({ ...base, port: port("Invoice amount").p, noRepair: true, map: answer() as ExtractionMap, mapAsk: mapAsk(answer("Invoice amount")) });
  assert.deepEqual(r, { ok: false, why: "no_source", seen: "sources 1/30 (table 1), controls 1/80" });
  assert.equal(asks.length, 0);
});

test("round-5 LOW-1: a saved first key of ANOTHER table does not flag this one as 'starts later'", async () => {
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  // the first key was saved while reading another table (the explorer chose this one after a lost read)
  const progress: { firstKey?: string; source?: string } = { firstKey: KEY(7), source: "table|Note No\u0001Amount" };
  const r = await extractOnce({ ...base, port: port().p, progress, map: answer() as ExtractionMap, mapAsk: mapAsk({}) });
  assert.ok(r.ok);
  assert.ok(!r.lines.some((l) => /starts later/.test(l)), `lines: ${r.lines.join(" | ")}`);
  assert.equal(progress.firstKey, KEY(1), "this table's first key replaces the other table's");
});

test("round-6 MED-B: the same table with its caption dropped or reworded on a retry is still the same source", async () => {
  const { sourceIdOf } = await import("./step");
  const m = answer() as ExtractionMap;
  const noCaption = { ...m, source: { ...m.source } } as ExtractionMap;
  delete (noCaption.source as { caption?: string }).caption;
  const reworded = { ...m, source: { ...m.source, caption: "Invoices, page 2 of 3" } } as ExtractionMap;
  assert.equal(sourceIdOf(noCaption), sourceIdOf(m));
  assert.equal(sourceIdOf(reworded), sourceIdOf(m));
  assert.notEqual(sourceIdOf({ ...m, source: { ...m.source, headers: ["Note No", "Amount"] } } as ExtractionMap), sourceIdOf(m));
  // a retry of the same table that starts on page 2, its map now without the caption: still flagged
  setExtractFileStore(memoryFileStore());
  const { mapAsk } = rig();
  const progress: { firstKey?: string; source?: string } = { firstKey: KEY(1), source: sourceIdOf(m) };
  const late: ExtractPort = { ...port().p, read: async (x) => port().p.read(x).then((r) => ({ ...r, page_key: KEY(5), next: "disabled" as const })) };
  const r = await extractOnce({ ...base, port: late, progress, map: noCaption, mapAsk: mapAsk({}) });
  assert.ok(r.ok);
  assert.ok(r.lines.some((l) => /starts later/.test(l)), `lines: ${r.lines.join(" | ")}`);
});

// ── Run 3: "githb react repo how many stars": a one-row read is told on the card, never to a model ────────────────────
import { cardLine } from "../brain/context";
import { ANSWER_TEXT_MAX, answerOf } from "./step";

test("run 3: a fact read (one row) is shown on the card beside its label; the brain's line of the card holds no value", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const facts: PageStructure = { url_path: "/facebook/react", sources: [{ index: 0, kind: "fields", headers: ["stars", "watching", "forks"], rows: 1, shapes: [shape({ id: 1 }), shape({ id: 1 }), shape({ id: 1 })] }], controls: [] };
  const p: ExtractPort = {
    scan: async () => facts,
    read: async () => ({ ok: true, missing: [], rows: [["251k"]], next: "absent", page_key: KEY(1) }),
    next: async () => false,
  };
  const map = { v: 1, source: { kind: "fields", headers: ["stars", "watching", "forks"], index: 0 }, columns: [{ header: "stars", field: "stars", type: "text" }], format: "xlsx" };
  const r = await extractOnce({ ...base, goal: "githb react repo how many stars", port: p, ask: { reason: "read the star count" }, mapAsk: mapAsk(map) });
  assert.ok(r.ok);
  assert.equal(r.answered, true);
  const card = r.card.data as { markdown: string; extract: { fileId: string; answer?: { label: string; value: string }[] } };
  assert.deepEqual(card.extract.answer, [{ label: "stars", value: "251k" }], "the owner sees the star count");
  assert.deepEqual(assertNoValues([card.markdown, cardLine(r.card), asks[0]!.user, asks[0]!.system], ["251k"]), [], "no model ever reads it");
});

test("run 3: answerOf only for one row of at most 8 columns, empty cells left out", () => {
  const m = (n: number) => ({ columns: Array.from({ length: n }, (_, i) => ({ header: `h${i}`, field: `f${i}`, type: "text" as const })) }) as unknown as ExtractionMap;
  assert.deepEqual(answerOf(m(2), [["1", ""]]), [{ label: "h0", value: "1" }]);
  assert.equal(answerOf(m(2), [["1", "2"], ["3", "4"]]), undefined, "a table is the file");
  assert.equal(answerOf(m(9), [Array(9).fill("1")]), undefined, "too many values for a card");
  assert.equal(answerOf(m(1), [[""]]), undefined, "nothing read");
});

test("live run 11: pick first with a count shows that many values in page order, numbered; one column only", () => {
  const one = { columns: [{ header: "#2", field: "name", type: "text" }], pick: { header: "#2", want: "first", count: 3 } } as unknown as ExtractionMap;
  const rows = [["Men Tshirt"], [""], ["Pure Cotton V-Neck T-Shirt"], ["Green Side Placket Detail T-Shirt"], ["Premium Polo T-Shirts"]];
  assert.deepEqual(answerOf(one, rows), [{ label: "1", value: "Men Tshirt" }, { label: "2", value: "Pure Cotton V-Neck T-Shirt" }, { label: "3", value: "Green Side Placket Detail T-Shirt" }]);
  assert.deepEqual(answerOf(one, [["Men Tshirt"]]), [{ label: "1", value: "Men Tshirt" }], "fewer rows than asked");
  const two = { columns: [{ header: "a", field: "a", type: "text" }, { header: "b", field: "b", type: "text" }], pick: { header: "a", want: "first", count: 3 } } as unknown as ExtractionMap;
  assert.deepEqual(answerOf(two, [["x", "1"], ["y", "2"]]), [{ label: "a", value: "x" }, { label: "b", value: "1" }], "several columns: the first row");
  assert.equal(zExtractionMap.safeParse({ v: 1, source: { kind: "list", headers: ["#1"], index: 0 }, columns: [{ header: "#1", field: "n", type: "text" }], format: "xlsx", pick: { header: "#1", want: "max", count: 3 } }).success, false, "count only with first");
});

// Live run 6 (wiki-open-l1, mdn-fact): the article's lead paragraph is read by code and shown whole on the owner's card (one
// column: up to ANSWER_TEXT_MAX), so "tell me its first sentence" gets the sentence; the map AI and the brain never read it.
test("run 6: a lead paragraph read is the card's answer, never a model's input", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const lead = "The Charminar (lit. 'four minarets') is a monument located in Hyderabad, Telangana, India. " + "It was built in 1591 as a mosque and a symbol of the city, and it stands at the centre of the old town. ".repeat(3);
  const st: PageStructure = { url_path: "/wiki/Charminar", sources: [{ index: 0, kind: "fields", caption: "Charminar", headers: ["Lead paragraph"], rows: 1, shapes: [shape({})] }], controls: [] };
  const p: ExtractPort = { scan: async () => st, read: async () => ({ ok: true, missing: [], rows: [[lead]], next: "absent", page_key: KEY(1) }), next: async () => false };
  const map = { v: 1, source: { kind: "fields", headers: ["Lead paragraph"], index: 0, caption: "Charminar" }, columns: [{ header: "Lead paragraph", field: "lead", type: "text" }], format: "xlsx" };
  const r = await extractOnce({ ...base, goal: "open the article Charminar and tell me its first sentence", port: p, ask: { reason: "read article first sentence" }, mapAsk: mapAsk(map) });
  assert.ok(r.ok);
  const card = r.card.data as { markdown: string; extract: { answer?: { label: string; value: string }[] } };
  assert.equal(card.extract.answer?.[0]?.value, lead.trim().slice(0, ANSWER_TEXT_MAX), "the paragraph, not cut at 200");
  assert.ok(lead.trim().length > 200);
  const { text } = await import("@/components/templates/schemas");
  assert.ok(text.data.safeParse(r.card.data).success, "the text card's schema takes it");
  assert.deepEqual(assertNoValues([card.markdown, cardLine(r.card), asks[0]!.user, asks[0]!.system], ["four minarets"]), [], "no model ever reads it");
});

// ── Live run 4: "who owes the most" / "sabse zyada due kiska": code picks the row, the model names only the column ─────
import { pickedRow } from "./step";

const TI_HEADERS = ["Last Name", "First Name", "Email", "Due", "Web Site", "Action"];
const TI_ROWS = [
  ["Smith", "John", "jsmith@example.com", "$50.00", "http://www.jsmith.example", "edit delete"],
  ["Bach", "Frank", "fbach@example.com", "$51.00", "http://www.frank.example", "edit delete"],
  ["Doe", "Jason", "jdoe@example.com", "$100.00", "http://www.jdoe.example", "edit delete"],
  ["Conway", "Tim", "tconway@example.com", "$50.00", "http://www.timconway.example", "edit delete"],
];
const tiMap = (want: "max" | "min" = "max"): ExtractionMap => ({
  v: 1, source: { kind: "table", headers: TI_HEADERS, index: 0 },
  columns: [
    { header: "Last Name", field: "last_name", type: "text" }, { header: "First Name", field: "first_name", type: "text" },
    { header: "Due", field: "due", type: "money" },
  ],
  pick: { header: "Due", want }, format: "xlsx",
});
const tiCells = (cols: number[]) => TI_ROWS.map((r) => cols.map((i) => r[i]!));

test("run 4: pickedRow compares money cells in code: max and min, ties keep the first, nothing numeric is no row", () => {
  const rows = tiCells([0, 1, 3]);
  assert.deepEqual(pickedRow(tiMap("max"), rows), ["Doe", "Jason", "$100.00"]);
  assert.deepEqual(pickedRow(tiMap("min"), rows), ["Smith", "John", "$50.00"], "a tie ($50 twice) keeps the first in page order");
  assert.equal(pickedRow(tiMap(), [["a", "b", "n/a"], ["c", "d", ""]]), undefined);
  assert.deepEqual(pickedRow(tiMap(), [["a", "b", "1,20,000.00"], ["c", "d", "(5,00,000)"], ["e", "f", "99,999"]]), ["a", "b", "1,20,000.00"], "Indian grouping and a bracketed negative");
  const dated = { ...tiMap(), columns: [...tiMap().columns.slice(0, 2), { header: "Due", field: "due", type: "date" as const }] };
  assert.deepEqual(pickedRow(dated, [["a", "b", "01/02/2026"], ["c", "d", "15/12/2026"], ["e", "f", "03/03/2025"]]), ["c", "d", "15/12/2026"], "dates compare as dates");
});

test("run 4: answerOf shows the picked row of many rows; without pick a table is still the file only", () => {
  assert.deepEqual(answerOf(tiMap(), tiCells([0, 1, 3])), [
    { label: "Last Name", value: "Doe" }, { label: "First Name", value: "Jason" }, { label: "Due", value: "$100.00" },
  ]);
  const { pick: _p, ...plain } = tiMap();
  void _p;
  assert.equal(answerOf(plain as ExtractionMap, tiCells([0, 1, 3])), undefined);
});

test("live run 6: a one-fact read of several rows shows that row on the card: the first in page order, or the latest year", () => {
  // wiktionary-meaning ("tell me its first meaning") read 2 rows and wikipedia-fact ("find the population") read 4: before,
  // no value was on the card and FINORCH said "the result card shows" it.
  const meaning: ExtractionMap = {
    v: 1, source: { kind: "list", headers: ["Meaning"], index: 0 }, columns: [{ header: "Meaning", field: "meaning", type: "text" }],
    pick: { header: "Meaning", want: "first" }, format: "xlsx",
  };
  assert.deepEqual(answerOf(meaning, [[""], ["A fortunate chance discovery."], ["Another sense."]]), [{ label: "Meaning", value: "A fortunate chance discovery." }], "the first row with that cell");
  assert.equal(answerOf(meaning, [[""], [" "]]), undefined, "nothing read");
  const series = (type: "number" | "date"): ExtractionMap => ({
    v: 1, source: { kind: "table", headers: ["Year", "Pop.", "±%"], index: 0 },
    columns: [{ header: "Year", field: "year", type }, { header: "Pop.", field: "population", type: "number" }, { header: "±%", field: "change_percent", type: "percent" }],
    pick: { header: "Year", want: "max" }, format: "xlsx",
  });
  const rows = [["1981", "2,251,000", ""], ["1991", "3,145,000", "+39.7%"], ["2011", "6,993,262", "+23.5%"], ["2001", "5,682,000", "+80.6%"]];
  for (const t of ["number", "date"] as const) assert.deepEqual(answerOf(series(t), rows)?.find((a) => a.label === "Pop.")?.value, "6,993,262", t);
  assert.equal(EXTRACT_TERMS.answerPick("Meaning", "first"), "The first Meaning:");
  assert.match(EXTRACT_TERMS.answerPick("Due", "max"), /highest Due/);
});

test("run 4 (the-internet /tables): the owner's card names who owes the most; no model ever reads a cell", async () => {
  setExtractFileStore(memoryFileStore());
  const { asks, mapAsk } = rig();
  const tables: PageStructure = {
    url_path: "/tables",
    sources: [0, 1].map((index) => ({ index, kind: "table" as const, headers: TI_HEADERS, rows: 4, shapes: TI_HEADERS.map((_, i) => shape(i === 3 ? { num: 4 } : {})) })),
    controls: [{ role: "link", label: "edit" }, { role: "link", label: "delete" }],
  };
  const p: ExtractPort = {
    scan: async () => tables,
    read: async (m) => {
      assert.equal("pick" in m, true, "the port gets the whole map here; the ws port strips pick (forPage)");
      const at = m.columns.map((c) => TI_HEADERS.indexOf(c.header));
      return { ok: true, missing: [], rows: TI_ROWS.map((r) => at.map((i) => r[i]!)), next: "absent", page_key: KEY(1) };
    },
    next: async () => false,
  };
  const r = await extractOnce({ ...base, goal: "on the-internet herokuapp tables page who owes the most in the first table", port: p, ask: { reason: "read who owes the most" }, mapAsk: mapAsk(tiMap()) });
  assert.ok(r.ok);
  assert.equal(r.answered, true, "the fact was told: DONE needs no page check (training toldAnswer)");
  assert.deepEqual(r.map.pick, { header: "Due", want: "max" }, "the saved step keeps the question: replay picks again with no AI");
  const card = r.card.data as { markdown: string; extract: { answer?: { label: string; value: string }[] } };
  assert.deepEqual(card.extract.answer?.map((a) => a.value), ["Doe", "Jason", "$100.00"]);
  assert.match(card.markdown, /The row with the highest Due:/);
  const cells = TI_ROWS.flat().filter((c) => !/^(edit delete)$/.test(c));
  assert.deepEqual(assertNoValues([card.markdown, cardLine(r.card), asks[0]!.user, asks[0]!.system], cells), [], "no cell in any model text");
});
