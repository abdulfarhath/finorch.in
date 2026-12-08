/**
 * Feature #7 bench: DATA EXTRACTION TO A FIXED FORMAT ("pull the invoice table from this page into Excel").
 * The synthetic invoices.test page (apps/simulator/src/invoices.ts: 25 rows, 10 per page, "Next page") is served in
 * process; the real engine learns the task (the scripted explorer says EXTRACT, the scripted model answers
 * `extraction_map` from labels and shapes only), code reads the cells through the fake extension, validates and
 * writes the file, and the saved skill replays with no AI call. Rows:
 *   extract-map-from-labels-only, values-never-in-prompt, paginated-table-all-rows, type-validation-flags-bad-cells,
 *   replay-extract-no-ai, changed-page-repairs-map.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { invoices, type InvoiceOptions } from "../../../../simulator/src/invoices";
import { assertNoValues } from "@/lib/extract/leak";
import { csvRecords, filesOf, skillVersions, unzip, aiRows } from "../harness/extract-helpers";
import { invoicesScript } from "../harness/explorer-policy";
import { lastCard, lastRun, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORDER = "pull the invoice table from the invoices site into Excel";
const HEADERS = ["Invoice No", "Date", "Customer", "Amount", "Status"];

/** Every cell value of the fixture, all pages (what must never reach a model). */
const cellValues = (o: InvoiceOptions = {}) => [...new Set(invoices(o).flatMap((i) => [i.no, i.date, i.customer, i.amount, i.status]))];
/** The run engine's AI calls (the explorer, the map, the resolver). The chat's own brain reply to "run it" is not the run. */
const runCalls = (w: World, from: number) => w.model.log.slice(from).filter((r) => ["extraction_map", "explore_act", "act", "recipe_tidy"].includes(r.tool));
const requestTexts = (w: World) => w.model.log.map((r) => r.text);

const csvWorld = (o: InvoiceOptions = {}) => ({ explorer: { inv: invoicesScript({ format: "csv" }) }, invoices: o });

/** The order, learned to the end: the run's file and chat. */
async function learn(w: World) {
  await w.human.say(ORDER);
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", "the learning run ends done");
  return run;
}

scenario("extract-map-from-labels-only", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  const run = await learn(w);
  const reqs = w.model.byTool("extraction_map");
  assert.equal(reqs.length, 1, "one model request makes the map");
  const text = reqs[0]!.user;
  for (const h of HEADERS) assert.ok(text.includes(`"${h}"`), `the request names the header ${h}`);
  assert.ok(text.includes(`button "Next page"`), "the request names the next-page control by label");
  assert.match(text, /number-like \d+, date-like \d+, id-like \d+/, "the request holds the per-column shape counts");
  assert.match(text, /Source 0: table, caption "Invoices", 10 rows/, "the request holds the row count of the shown page only");
  assert.deepEqual(assertNoValues([text], cellValues()), [], "no cell value in the request");
  // The step is saved with the map the AI wrote from labels.
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  const [v] = (await skillVersions(w, sub.id)).filter((x) => x.status === "approved");
  assert.ok(v, "the saved skill is approved");
  assert.ok(v.kinds.includes("extract"), `the saved skill has an extract step (steps: ${v.kinds.join(", ")})`);
  const map = v.extractMaps[0]!;
  assert.deepEqual(map.source.headers, HEADERS, "the map's source headers are the page's headers");
  assert.deepEqual(map.columns.map((c) => c.header), HEADERS);
  assert.deepEqual(map.columns.map((c) => c.type), ["id", "date", "text", "money", "text"], "types come from the shape counts");
  assert.equal(map.pagination?.next.label, "Next page", "the next-page control is saved by label");
  assert.equal(map.format, "csv");
  assert.equal((await filesOf(w, run.id)).length, 1, "the learning run wrote its file");
});

scenario("values-never-in-prompt", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  // The whole life of the task: learn, save, the site is redesigned, replay (the map is repaired from labels).
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  w.invoices.layout = "v2";
  await runSkill(w, sub.id, ORDER);
  assert.ok(w.model.byTool("extraction_map").length >= 2, "both the new map and the repair asked the model");
  assert.ok(w.model.log.length > 3, "the checks below read real requests");
  const found = assertNoValues(requestTexts(w), cellValues());
  assert.deepEqual(found, [], `a cell value reached a model request: ${found.join(", ")}`);
  // The checker is not blind: a request that does hold one is caught.
  assert.deepEqual(assertNoValues(["x INV-0007 y"], cellValues()), ["INV-0007"]);
  // Every request still has its ai_usage row (R11), and none is a values request.
  assert.ok(w.model.log.every((r) => r.tool !== "extract_values"), "no request exists to read values");
});

scenario("paginated-table-all-rows", { world: { invoices: {}, explorer: { inv: invoicesScript({ format: "xlsx" }) } }, invariants: { secrets: cellValues() } }, async (w) => {
  const run = await learn(w);
  const [file] = await filesOf(w, run.id);
  assert.ok(file, "the run stored a file");
  assert.equal(file.rows, 25, "25 rows over 3 pages");
  assert.match(file.name, /\.xlsx$/);
  assert.equal(file.bytes.subarray(0, 2).toString("latin1"), "PK", "an xlsx is a zip");
  const parts = unzip(file.bytes);
  const sheet = parts.get("xl/worksheets/sheet1.xml")?.toString("utf8");
  assert.ok(sheet, `the zip holds the sheet (parts: ${[...parts.keys()].join(", ")})`);
  const nos = [...sheet.matchAll(/INV-\d{4}/g)].map((m) => m[0]);
  const want = invoices().map((i) => i.no);
  assert.deepEqual(nos, want, "every invoice number, once, in page order");
  assert.equal(new Set(nos).size, 25, "no duplicates");
  assert.ok(w.ext.tab!.url.endsWith("/invoices?page=3"), `the tab ends on page 3 (url ${w.ext.tab!.url})`);
  const nexts = w.ext.acts.filter((a) => a.op === "EXTRACT_NEXT" && a.runId === run.id);
  assert.equal(nexts.length, 2, "two clicks on Next page for three pages");
  assert.ok(nexts.every((a) => a.reply === "ok"));
  assert.equal(w.model.byTool("extraction_map").length, 1, "the pages after the first needed no AI");
});

scenario("type-validation-flags-bad-cells", { world: csvWorld({ bad: true }), invariants: { secrets: cellValues({ bad: true }) } }, async (w) => {
  const run = await learn(w);
  const [file] = await filesOf(w, run.id);
  assert.ok(file);
  assert.equal(file.rows, 25);
  assert.equal(file.problems, 2, "two problems: one bad amount, one impossible date");
  const rec = csvRecords(file.bytes);
  assert.equal(rec[0]!.amount, "2234.5", "a good money cell is written as a number");
  assert.equal(rec[0]!.date, "2026-01-04", "a good date is written as an ISO date");
  assert.equal(rec[3]!.amount, "12,3a4.00", "the bad cell keeps its text (nothing is lost)");
  // The owner is told, in plain words, where: row 4 amount, row 7 date (no value in the message).
  const card = JSON.stringify((await w.human.cards()).filter((c) => JSON.stringify(c.data).includes("/api/extract") || c.data.extract));
  assert.match(card, /Row 4, amount: not a number/);
  assert.match(card, /Row 7, date: not a date/);
  for (const v of ["12,3a4.00", "31/02/2026"]) assert.ok(!JSON.stringify(await w.human.cards()).includes(v), `the card does not repeat the bad value ${v}`);
  assert.deepEqual(assertNoValues(requestTexts(w), ["12,3a4.00", "31/02/2026"]), []);
});

scenario("replay-extract-no-ai", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  const first = await learn(w);
  const [file1] = await filesOf(w, first.id);
  assert.ok(file1);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  const before = w.model.log.length;
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.notEqual(replay.id, first.id);
  assert.equal(replay.status, "done", "the replay ends done");
  assert.deepEqual(runCalls(w, before).map((r) => r.tool), [], "the replay made no map, explorer or resolver request");
  // The chat's own reply to "run it" (purpose chat) may be booked on the run; the run itself books none.
  assert.deepEqual((await aiRows(w, replay.id)).filter((p) => p !== "chat"), [], "no explore / repair ai_usage row for the replay run");
  const [file2] = await filesOf(w, replay.id);
  assert.ok(file2, "the replay wrote its own file");
  assert.equal(file2.rows, 25);
  assert.deepEqual(csvRecords(file2.bytes), csvRecords(file1.bytes), "the replay read the same table");
  assert.ok(await lastCard(w, "text"), "the chat answered");
});

scenario("changed-page-repairs-map", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  const first = await learn(w);
  const [file1] = await filesOf(w, first.id);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // The site is redesigned: "Amount" is now "Invoice amount" and the column moved to the front.
  w.invoices.layout = "v2";
  const before = w.model.log.length;
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(replay.status, "done", "the replay ends done");
  const asked = runCalls(w, before);
  assert.deepEqual(asked.map((r) => r.tool), ["extraction_map"], "exactly one request: the repair");
  assert.equal(asked[0]!.purpose, "repair", "it is a repair, not a new map");
  assert.ok(asked[0]!.user.includes(`"Invoice amount"`), "the request names the new header");
  assert.ok(asked[0]!.user.includes("Saved map to repair"), "the request holds the saved map");
  assert.deepEqual(assertNoValues([asked[0]!.text], cellValues()), [], "the repair request holds no value");
  const [file2] = await filesOf(w, replay.id);
  assert.ok(file2);
  const a = csvRecords(file1!.bytes);
  const b = csvRecords(file2.bytes);
  assert.equal(b.length, 25);
  assert.deepEqual(b.map((r) => r.amount), a.map((r) => r.amount), "the amount field reads the renamed column");
  assert.deepEqual(b.map((r) => r.invoice_no), a.map((r) => r.invoice_no), "the other fields still read their columns");
  // The repaired map is saved as the next, signed version; the third run needs no AI.
  const versions = await skillVersions(w, sub.id);
  const live = versions.filter((v) => v.status === "approved");
  assert.equal(live.length, 1, "one live version");
  assert.ok(live[0]!.version >= 2 && live[0]!.signed, "the repaired map is a new signed version");
  assert.ok(live[0]!.extractMaps[0]!.source.headers.includes("Invoice amount"), "the saved map points at the new header");
  const mark = w.model.log.length;
  const third = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(third.status, "done");
  assert.deepEqual(runCalls(w, mark).map((r) => r.tool), [], "the third run (same new page) made no map, explorer or resolver request");
  assert.equal((await filesOf(w, third.id))[0]?.rows, 25);
});
