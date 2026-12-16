/**
 * Feature #7 bench: DATA EXTRACTION TO A FIXED FORMAT ("pull the invoice table from this page into Excel").
 * The synthetic books.test page (apps/simulator/src/invoices.ts: 25 rows, 10 per page, "Next page") is served in
 * process; the real engine learns the task (the scripted explorer says EXTRACT, the scripted model answers
 * `extraction_map` from labels and shapes only), code reads the cells through the fake extension, validates and
 * writes the file, and the saved skill replays with no AI call. Rows:
 *   extract-map-from-labels-only, values-never-in-prompt, paginated-table-all-rows, type-validation-flags-bad-cells,
 *   replay-extract-no-ai, changed-page-repairs-map.
 * Fix round 2 (review of 26748ad): moved-columns-code-fit-signed, extract-same-page-twice-refused, changed-page-other-table-not-read,
 *   prepare-mode-extract-first-page, lost-socket-extract-retries.
 * Fix round 3: lost-socket-mid-pagination-flags-partial, lost-socket-three-times-hands-over, extract-two-tables-same-page-allowed;
 *   extract-same-page-twice-refused now refuses by source (after the map), prepare-mode-extract-first-page asks no repair.
 * The fake extension answers `extract` frames through the REAL relay and the real content-script logic (ext.ts).
 */
import "../harness/env";
import { setQualityFirst } from "@/lib/policy";
import assert from "node:assert/strict";
import { invoices, type InvoiceOptions } from "../../../../simulator/src/invoices";
import { REPO_STARS } from "../../../../simulator/src/repo";
import { DUES } from "../../../../simulator/src/practice";
import { assertNoValues } from "@/lib/extract/leak";
import { q } from "../harness/checks";
import { csvRecords, filesOf, skillVersions, unzip, aiRows } from "../harness/extract-helpers";
import { invoicesScript, invoicesTwiceScript, invoicesTwoTablesScript } from "../harness/explorer-policy";
import { lastCard, lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { WA } from "../harness/states";
import { POST as createRunRoute } from "@/app/api/runs/route";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const ORDER = "pull the invoice table from the books site into Excel";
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
  // M4: an AI repair is a DRAFT the owner saves (only a code fit is signed at once). The live version is still the first.
  let versions = await skillVersions(w, sub.id);
  const live0 = versions.filter((v) => v.status === "approved");
  assert.equal(live0.length, 1, "one live version before the owner saves");
  assert.equal(live0[0]!.version, 1, "an AI repair is not signed by itself");
  assert.ok(live0[0]!.extractMaps[0]!.source.headers.includes("Amount"), "the live map still has the old header");
  const drafts = versions.filter((v) => v.status === "draft");
  assert.equal(drafts.length, 1, "the repaired map is one draft");
  assert.ok(drafts[0]!.extractMaps[0]!.source.headers.includes("Invoice amount"), "the draft points at the new header");
  assert.match(JSON.stringify((await w.human.cards()).map((c) => c.data)), /matched the columns again/, "the card says the columns were matched again");
  // The owner saves it: the next, signed version; the third run needs no AI.
  await w.human.save("invoice table");
  versions = await skillVersions(w, sub.id);
  const live = versions.filter((v) => v.status === "approved");
  assert.equal(live.length, 1, "one live version");
  assert.ok(live[0]!.version >= 2 && live[0]!.signed, "the saved repair is a new signed version");
  assert.ok(live[0]!.extractMaps[0]!.source.headers.includes("Invoice amount"), "the saved map points at the new header");
  const mark = w.model.log.length;
  const third = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(third.status, "done");
  assert.deepEqual(runCalls(w, mark).map((r) => r.tool), [], "the third run (same new page) made no map, explorer or resolver request");
  assert.equal((await filesOf(w, third.id))[0]?.rows, 25);
});

scenario("moved-columns-code-fit-signed", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  const first = await learn(w);
  const [file1] = await filesOf(w, first.id);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // The columns moved, no header was renamed: code alone fits the saved map.
  w.invoices.layout = "v4";
  const before = w.model.log.length;
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(replay.status, "done");
  assert.deepEqual(runCalls(w, before).map((r) => r.tool), [], "zero AI requests for a column move");
  assert.deepEqual((await aiRows(w, replay.id)).filter((p) => p !== "chat"), [], "no ai_usage row for the run");
  const [file2] = await filesOf(w, replay.id);
  assert.deepEqual(csvRecords(file2!.bytes), csvRecords(file1!.bytes), "the same fields, read from the moved columns");
  const live = (await skillVersions(w, sub.id)).filter((v) => v.status === "approved");
  assert.equal(live.length, 1);
  assert.ok(live[0]!.version >= 2 && live[0]!.signed, "a code fit is signed at once as the next version");
  assert.deepEqual(live[0]!.extractMaps[0]!.source.headers, ["Status", "Invoice No", "Customer", "Date", "Amount"], "the saved map follows the page's order");
});

scenario("changed-page-other-table-not-read", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  const first = await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // The Invoices table is gone; a "Credit notes" table with the SAME headers is shown instead.
  w.invoices.layout = "v3";
  const before = w.model.log.length;
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.notEqual(replay.id, first.id);
  const asked = runCalls(w, before);
  assert.deepEqual(asked.map((r) => r.tool), ["extraction_map"], "code did not fit it: one labels-only repair request");
  assert.equal(asked[0]!.purpose, "repair");
  assert.ok(asked[0]!.user.includes(`caption "Invoices"`) && asked[0]!.user.includes(`caption "Credit notes"`), "the request holds both captions");
  assert.deepEqual(assertNoValues([asked[0]!.text], cellValues()), [], "no value in the request");
  assert.deepEqual(await filesOf(w, replay.id), [], "the credit notes were NOT exported as the invoices");
  assert.equal(replay.status, "needs_repair", "the run needs repair; the owner is asked");
  assert.deepEqual((await skillVersions(w, sub.id)).filter((v) => v.status !== "retired" && v.version > 1), [], "no new version from a refused repair");
});

scenario("prepare-mode-extract-first-page", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // A prepare run (no acts, R12): the extract step reads the first page only and never presses Next page.
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subagentId: sub.id }),
  })));
  assert.equal(res.status, 201, await res.clone().text());
  const { run } = (await res.json()) as { run: { id: string } };
  await w.db.owner.execute(`update runs set mode = 'prepare' where id = '${run.id}'` as never);
  const before = w.model.log.length;
  await w.ext.start({ run_id: run.id, mode: "prepare", start_url: "https://books.test/invoices" });
  await w.idle();
  const got = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.equal(got.status, "done", "the prepare run ends (the step is neither ticked by hand nor polled for ever)");
  assert.deepEqual(w.ext.acts.filter((a) => a.runId === run.id && a.op === "EXTRACT_NEXT"), [], "Next page was never pressed");
  const [file] = await filesOf(w, run.id);
  assert.ok(file, "the first page was read into a file");
  assert.equal(file.rows, 10, "the first page only");
  assert.ok(file.problems >= 1, "the file is flagged partial");
  assert.match(JSON.stringify(await w.human.cards()), /only read the first page/, "the owner is told");
  assert.deepEqual(runCalls(w, before).map((r) => r.tool), [], "no AI call");
});

scenario("lost-socket-extract-retries", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // The socket drops while the server waits for the page's read: not "needs repair" and not a human step; it retries.
  w.ext.dropOnExtract = "read";
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(w.ext.extractDrops, 1, "the drop really fired");
  assert.equal(replay.status, "done", `the run retried and ended done (status ${replay.status})`);
  const [file] = await filesOf(w, replay.id);
  assert.equal(file?.rows, 25, "the retry read the whole table");
  const flagged = await q<{ n: number }>(w, `select count(*)::int as n from run_steps where run_id = '${replay.id}' and (failure_class is not null or method = 'human')`);
  assert.equal(flagged[0]!.n, 0, "no failed or human step row");
});

scenario("lost-socket-mid-pagination-flags-partial", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // W6: the socket drops on the SECOND read (page 1 was read, Next page was pressed). The retry finds the tab on page 2:
  // the file must never be a silently short "complete" file.
  w.ext.dropPlan = { op: "read", after: w.ext.extractSeenCount("read") + 1, times: 1 };
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(w.ext.extractDrops, 1, "the drop really fired (on the second read)");
  assert.equal(replay.status, "done", `the run retried and ended done (status ${replay.status})`);
  const [file] = await filesOf(w, replay.id);
  assert.ok(file, "the retry stored a file");
  const flagged = file.problems >= 1 && /starts later/.test(JSON.stringify(await w.human.cards()));
  const complete = file.rows === 25;
  assert.ok(flagged || complete, `the file (${file.rows} rows, ${file.problems} problems) is flagged partial or complete, never silently short`);
  assert.ok(file.rows < 25 ? flagged : true);
  assert.equal(file.rows, 15, "the retry read pages 2 and 3 (no re-open): the first 10 rows are missing, and the owner is told");
  assert.ok(flagged, "the owner is told the file starts later");
});

scenario("lost-socket-three-times-hands-over", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // M-a: every reopened socket loses the first read again. The count is durable (loop_state): after EXTRACT_LOST_MAX the owner does the step.
  w.ext.dropPlan = { op: "read", after: w.ext.extractSeenCount("read"), times: 6 };
  const replay = (await runSkill(w, sub.id, ORDER))!;
  assert.equal(w.ext.extractDrops, 3, "dropped exactly EXTRACT_LOST_MAX times, then handed over (no loop)");
  assert.equal(replay.status, "needs_repair", `the owner is asked: a replay's blocked step shows as needs_repair (status ${replay.status})`);
  assert.deepEqual(await filesOf(w, replay.id), [], "no file");
  const rows = await q<{ n: number }>(w, `select count(*)::int as n from runs where id = '${replay.id}' and loop_state ? 'needsRepair'`);
  assert.equal(rows[0]!.n, 0, "a lost page does not set the repair flag");
});

scenario("extract-same-page-twice-refused", { world: { explorer: { inv: invoicesTwiceScript({ format: "csv" }) }, invoices: {} }, invariants: { secrets: cellValues() } }, async (w) => {
  // L4: a second EXTRACT of the same page in one learning run is refused (a failed try with a plain reason), not written twice.
  const run = await learn(w);
  assert.equal((await filesOf(w, run.id)).length, 1, "one file, not two");
  assert.ok(w.model.byTool("explore_act").some((r) => r.user.includes("already copied into a file")), "the explorer was told why");
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  const [v] = (await skillVersions(w, sub.id)).filter((x) => x.status === "approved");
  assert.equal(v!.extractMaps.length, 1, "one extract step saved");
  // M-b: the guard is by source (page + table place, caption, headers), known only once the map is made: the refused call asked for a map, read nothing.
  assert.equal(w.model.byTool("extraction_map").length, 2, "the refused call made its map (to know the source), nothing more");
  assert.equal(w.ext.acts.filter((a) => a.runId === run.id && a.op === "EXTRACT_NEXT").length, 2, "the refused call pressed no Next page");
});

scenario("extract-two-tables-same-page-allowed", { world: { explorer: { inv: invoicesTwoTablesScript({ format: "csv" }) }, invoices: { twoTables: true } }, invariants: { secrets: cellValues() } }, async (w) => {
  // M-b: a second, DIFFERENT table on the same page is not the same copy: it gets its own file and its own saved step.
  const run = await learn(w);
  const files = await filesOf(w, run.id);
  assert.equal(files.length, 2, "two files: the invoices and the credit notes");
  assert.ok(!w.model.byTool("explore_act").some((r) => r.user.includes("already copied into a file")), "the explorer was not refused");
  const maps = w.model.byTool("extraction_map");
  assert.equal(maps.length, 2);
  await w.human.save("invoice and credit notes");
  const sub = await savedSubagent(w);
  const [v] = (await skillVersions(w, sub.id)).filter((x) => x.status === "approved");
  assert.equal(v!.extractMaps.length, 2, "two extract steps saved");
  assert.deepEqual(v!.extractMaps.map((m) => m.source.caption), ["Invoices", "Credit notes"]);
  assert.deepEqual(v!.extractMaps[1]!.source.headers, ["Note No", "Issued", "Reason", "Credit"]);
  assert.equal(v!.extractMaps[1]!.pagination, undefined, "the small table does not page");
});

scenario("prepare-mode-misfit-asks-no-repair", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  await learn(w);
  await w.human.save("invoice table");
  const sub = await savedSubagent(w);
  // The page changed (a renamed header: code cannot fit it). A prepare run looks only: no AI repair, no repair flag, the owner does the step.
  w.invoices.layout = "v2";
  const res = await w.as(() => createRunRoute(new Request("http://app.bench.test/api/runs", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ subagentId: sub.id }),
  })));
  assert.equal(res.status, 201, await res.clone().text());
  const { run } = (await res.json()) as { run: { id: string } };
  await w.db.owner.execute(`update runs set mode = 'prepare' where id = '${run.id}'` as never);
  const before = w.model.log.length;
  await w.ext.start({ run_id: run.id, mode: "prepare", start_url: "https://books.test/invoices" });
  await w.idle();
  assert.deepEqual(runCalls(w, before).map((r) => r.tool), [], "no AI repair request in prepare mode");
  assert.deepEqual(await filesOf(w, run.id), [], "nothing was exported");
  const got = (await w.allRuns()).find((r) => r.id === run.id)!;
  assert.notEqual(got.status, "needs_repair", "no repair flag");
  assert.equal(got.status, "waiting_human", "the owner does the step");
  assert.deepEqual((await skillVersions(w, sub.id)).filter((v) => v.status !== "retired" && v.version > 1), [], "no draft from a prepare run");
});

scenario("extract-rule-only-on-extract-orders", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  // D-ext8: the EXTRACT rule rides on the goal of a run the route model read as `extract` (an AI reading, no word list);
  // the explorer's system prompt has no extract rule, so every other run's prompt is as short as before (core3-b2).
  await learn(w);
  const mine = w.model.byTool("explore_act");
  assert.ok(mine.length > 0, "the learning run asked the explorer");
  assert.ok(mine.every((r) => /use op `EXTRACT`/.test(r.user)), "the extract run's goal carries the EXTRACT rule");
  assert.ok(mine.every((r) => !/EXTRACT`/.test(r.system)), "the system prompt has no extract rule");
  const from = w.model.log.length;
  await waOrder(w, WA);
  const wa = w.model.log.slice(from).filter((r) => r.tool === "explore_act");
  assert.ok(wa.length > 0, "the WhatsApp run asked the explorer");
  assert.ok(wa.every((r) => !/EXTRACT`/.test(r.text)), "a message order never sees the extract rule");
});

scenario("learn-lost-mid-pagination-new-reason-flags-partial", {
  world: { explorer: { inv: invoicesScript({ format: "csv", reasons: ["pull the invoice table", "pull the invoice rows into the file"] }) }, invoices: {} },
  invariants: { secrets: cellValues() },
}, async (w) => {
  // Round-4 H1 (W6): in a LEARNING run the socket drops on the second read (after Next page). The explorer asks again with
  // another wording of its reason; the retry state is keyed by the step, not by that text, so the short file is flagged.
  w.ext.dropPlan = { op: "read", after: w.ext.extractSeenCount("read") + 1, times: 1 };
  const run = await learn(w);
  assert.equal(w.ext.extractDrops, 1, "the drop really fired (on the second read)");
  const [file] = await filesOf(w, run.id);
  assert.ok(file, "the retry stored a file");
  assert.ok(file.rows < 25, `the retry started later (${file.rows} rows)`);
  assert.ok(file.problems >= 1 && /starts later/.test(JSON.stringify(await w.human.cards())), "the owner is told the file starts later");
});

scenario("no-format-named-csv-order-writes-csv", {
  world: { explorer: { inv: invoicesScript({ noFormat: true }) }, invoices: {} },
  invariants: { secrets: cellValues() },
}, async (w) => {
  // D-ext8: the explorer's tool names no format; the map model reads it from the goal (csv only when asked, else xlsx).
  await w.human.say("pull the invoice table from the books site into a CSV file");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done");
  const req = w.model.byTool("extraction_map")[0]!;
  assert.match(req.user, /^Format: xlsx, or csv if the goal asks for CSV$/m, "no format named: the map model decides from the goal");
  const [file] = await filesOf(w, run.id);
  assert.match(file!.name, /\.csv$/, "the order asked for CSV");
  assert.equal(csvRecords(file!.bytes).length, 25);
});

scenario("download-order-that-copied-a-table-is-an-extract-task", { world: csvWorld(), invariants: { secrets: cellValues() } }, async (w) => {
  // Round-6 MED-A: an order read as `download` whose run copied a table (no file of the site's own) is stored as an extract
  // task (a code fact), so later words read as `extract` stay with this task.
  await w.human.say("download the invoice table from the books site");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done");
  assert.match(w.model.byTool("explore_act")[0]!.user, /If the site gives the asked file itself/, "the download order's goal line");
  const [file] = await filesOf(w, run.id);
  assert.ok(file, "the table was copied into a file");
  assert.equal((run.loopState as { orderAction?: string }).orderAction, "extract", "the run's stored action follows what it did");
});

// ── Run 3 (15 Dec, live): "githb react repo how many stars" ─────────────────────────────────────────────────────────
// Trace: the repo page showed "Star 251k" and "251k stars", but no table held the count, the final check could not see the
// masked number, and the run ended "I tried 3 times but I could not read the star count". Now the count is a fact of the
// page (a one-row fields source): code reads it, the card shows it to the owner, and no model request ever holds it.

scenario("extract:tell-a-count-from-a-repo-page", { invariants: { secrets: [REPO_STARS] } }, async (w) => {
  await w.human.say("githb react repo how many stars on the books site");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ends done (status ${run.status})`);
  const told = (await w.human.cards()).filter((c) => c.t === "text").map((c) => c.data as { markdown?: string; extract?: { answer?: { label: string; value: string }[] } }).find((d) => d.extract?.answer);
  assert.deepEqual(told?.extract?.answer, [{ label: "stars", value: REPO_STARS }], "the card tells the owner the star count");
  assert.ok(!told!.markdown!.includes(REPO_STARS), "the value is not in the card's text the brain reads");
  const asks = w.model.byTool("explore_act");
  assert.ok(asks.length > 0 && asks.every((r) => /tell the user a fact the page shows/.test(r.user)), "the order read as extract: its goal carries the EXTRACT rule");
  assert.ok(asks.every((r) => !/EXTRACT`/.test(r.system)), "the explorer's system prompt stays without it (D-ext8)");
  const req = w.model.byTool("extraction_map")[0]!;
  assert.match(req.user, /Source \d+: fields, 1 row/, "the map model sees the page's facts as a one-row fields source");
  assert.ok(req.user.includes(`header "stars"`), "by name");
  assert.deepEqual(assertNoValues(requestTexts(w), [REPO_STARS, "51.9k", "6.6k", "251234"]), [], "no count reaches any model request");
});

scenario("extract:told-count-ends-done-in-quality-mode", { invariants: { secrets: [REPO_STARS] }, before: () => setQualityFirst(true) }, async (w) => {
  // The final "does the page show the task's result?" check cannot see a masked count, so it says no (3 tries, then a human
  // step, as in Run 3). A DONE right after an EXTRACT that told the owner the fact skips that check: the card is the result.
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "no", reason: "the count is masked" } : { happened: "yes", reason: "ok" }) });
  await w.human.say("githb react repo how many stars on the books site");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ends done (status ${run.status})`);
  assert.equal(w.model.byTool("effect_check").filter((r) => /whole task/.test(r.text)).length, 0, "no final check after the told answer");
  // Live run 10 (docs-three-pages): the done line lists what the run read (code's line; the invariant keeps it out of every prompt).
  const texts = (await w.human.cards()).filter((c) => c.t === "text").map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
  assert.ok(texts.some((t) => t.includes(`What I read: ${REPO_STARS}.`)), `the done line says the count: ${JSON.stringify(texts.slice(-2))}`);
});

// ── Run 4 (15 Dec, live): "on the-internet herokuapp tables page who owes the most in the first table" ──────────────────
// Trace: EXTRACT saved the 4 rows to a file, but only a one-row read was told on the card, the masked page could not show
// the final check who owes the most, and the run ended "I could not read who owes the most". Now the map names the column
// to compare (`pick`: Due, max; a label), code compares the cells, the card shows that one row, no model reads a cell.
const DUE_CELLS = DUES.flatMap((d) => [d.last, d.first, d.email, d.due, d.web]);

scenario("extract:who-owes-the-most-on-a-tables-page", { invariants: { secrets: DUE_CELLS }, before: () => setQualityFirst(true) }, async (w) => {
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "no", reason: "the dues are masked" } : { happened: "yes", reason: "ok" }) });
  await w.human.say("on the books tables page who owes the most in the first table");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "done", `the run ends done (status ${run.status})`);
  const told = (await w.human.cards()).filter((c) => c.t === "text").map((c) => c.data as { markdown?: string; extract?: { answer?: { label: string; value: string }[] } }).find((d) => d.extract?.answer);
  const got = Object.fromEntries((told?.extract?.answer ?? []).map((a) => [a.label, a.value]));
  assert.equal(got["Last Name"], "Doe", "the card names who owes the most");
  assert.equal(got["First Name"], "Jason");
  assert.equal(got["Due"], "$100.00");
  assert.match(told!.markdown!, /The row with the highest Due:/);
  const req = w.model.byTool("extraction_map")[0]!;
  assert.ok(req.user.includes(`header "Due"`), "the map model sees the column by its label");
  assert.equal(w.model.byTool("effect_check").filter((r) => /whole task/.test(r.text)).length, 0, "the told row is the result: no final page check");
  assert.deepEqual(assertNoValues(requestTexts(w), DUE_CELLS), [], "no cell of either table reaches any model request");
});
