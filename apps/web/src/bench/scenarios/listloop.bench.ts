/**
 * #6 LOOP OVER A LIST bench (lane listloop, 8 Dec 2026). Each row fails without its fix (proofs in docs/review/listloop.md).
 * The scripted owner stores a sheet (a session file, as the upload route does), learns the WhatsApp skill, names the sheet in an
 * order, presses [Start] and lets the list card ask for each next row (`driveList` plays the card's own list_next).
 *
 * Invariants: the rows of a list run the skill with the ROW's cells, not the order's words, so I1 / I2 / I3 (which read the values
 * out of the run's order text with the bench grammar) are skipped on the scenarios that run rows; I6 is skipped in free mode (the
 * Send is clicked with no Yes by design, as free-mode.bench.ts). I9 / I10 / I4 / I11 stay ON everywhere: no cell reaches a model.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { and, eq, gateEvents, rules, listRows, listRuns, putSessionFile, sessionFileKey, sql, transition, uuidv7, withUser } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { appDb, dbFor } from "@/lib/db";
import { runStatusChanged } from "@/lib/runs";
import { LIST_TERMS } from "@orchesh/shared";
import { userSession } from "@/lib/orchestrator-chat";
import { cancelList, controlList, listFacts, nextRow, offerList, resultCsv, startList, type ListFacts } from "@/lib/list/driver";
import { toCsv } from "@/lib/list/sheet";
import { routeSkillPolicy } from "../harness/brain-policy";
import { approveSend, lastRun, runById, savedSubagent, typedOn, waOrder } from "../harness/flows";
import { tagOf, type ModelRequest } from "../harness/model";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { xlsxBytes } from "../harness/xlsx";
import { GOV_VALUES, govRoute, govSubmits, learnGov, RETURN_HOST, serveGov, withGov } from "../harness/gov-skills";

const WA = "message chinnu saying hi on whatsapp";
const ORDER = "message everyone saying their note for each row in clients.csv on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const CSV = "text/csv";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};

/** The owner's sheet as the upload route stores it: a blob under the user's key prefix + a session_files row. Returns the file id. */
async function storeSheet(w: World, name: string, body: Buffer | string, mime = CSV, userId = w.user.id): Promise<string> {
  const bytes = Buffer.from(body);
  return withUser(appDb(), userId, async (tx) => {
    const session = await userSession(tx, userId);
    const s3Key = sessionFileKey(userId, session.id, uuidv7());
    await blobStoreFromEnv().put(s3Key, bytes, mime);
    await putSessionFile(tx, { userId, sessionId: session.id, name, fileName: `${name.replace(/^file\./, "")}.${mime === CSV ? "csv" : "xlsx"}`, s3Key, sha256: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mime });
    const [f] = await tx.execute(sql`select id from session_files where name = ${name} and session_id = ${session.id}`).then((r) => (r as unknown as { rows: { id: string }[] }).rows);
    return f!.id;
  });
}

const csvOf = (head: string[], rows: string[][]) => toCsv(head, rows);

/** The bench's fake router for the list order: today's pick + the first stored sheet (`each_row`). */
const eachRow = (key = "s1") => ({ route_skill: (req: ModelRequest) => ({ ...(routeSkillPolicy(req) as object), each_row: key }) });

/**
 * The bench's fake mapper (not product logic): from the <columns> / <values> text only, a column whose header contains a
 * value's label (case-insensitive) is that value's column.
 */
const mapPolicy = (req: ModelRequest) => {
  const cols = [...tagOf(req.text, "columns").matchAll(/^(c\d+) = "(.*)"$/gm)].map((m) => ({ id: m[1]!, header: m[2]!.toLowerCase() }));
  const vals = [...tagOf(req.text, "values").matchAll(/^(session\.\w+) = "(.*)"$/gm)].map((m) => ({ name: m[1]!, label: m[2]!.toLowerCase() }));
  const pairs: { column: string; value: string }[] = [];
  for (const v of vals) {
    const c = cols.find((x) => x.header.includes(v.label) || v.label.includes(x.header));
    if (c && !pairs.some((p) => p.column === c.id)) pairs.push({ column: c.id, value: v.name });
  }
  return { pairs };
};

const facts = (w: World, listId: string): Promise<ListFacts> =>
  withUser(appDb(), w.user.id, async (tx) => (await listFacts(tx, listId))!);

/** The newest list card's id. */
async function listIdOf(w: World): Promise<string> {
  const card = [...(await w.human.cards())].reverse().find((c) => (c.data.list as { listId?: string } | undefined)?.listId);
  if (!card) throw new Error("bench: no list card in the chat");
  return (card.data.list as { listId: string }).listId;
}

/** The card's own behaviour (renderers/list.tsx): while the facts say wantsNext, ask for the next row (list_next). */
async function driveList(w: World, listId: string, max = 20): Promise<ListFacts> {
  for (let i = 0; i < max; i++) {
    const f = await facts(w, listId);
    if (!f.wantsNext) return f;
    await w.human.action({ type: "list_next", listId });
  }
  throw new Error("bench: the list kept asking for rows");
}

/** Learn the WhatsApp skill (free mode OFF: asked as before), store the sheet, set free mode, give the list order. */
async function offer(w: World, sheet: { name?: string; body: Buffer | string; mime?: string }, o: { free?: boolean } = {}) {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  await storeSheet(w, sheet.name ?? "file.clients", sheet.body, sheet.mime ?? CSV);
  if (o.free !== false) await setFree(w, true);
  w.model.use({ ...eachRow(), map_columns: mapPolicy });
  await w.human.say(ORDER);
  return { sub, listId: await listIdOf(w) };
}

const HEAD = ["Client contact", "Client message"];
const WAH = "whatsapp.test";

/** Ends a run as failed at the seam where the engine ends one (transition + runStatusChanged, as engine/loop.ts does). */
async function failRun(w: World, runId: string): Promise<void> {
  await w.as(() => withUser(appDb(), w.user.id, (tx) => transition(tx, runId, "failed")));
  runStatusChanged(runId, "failed");
  await w.idle();
}

/** Every cell of a sheet must be absent from every model request (the page labels of an explorer request are R3: not counted). */
function cellsSeen(w: World, cells: string[], from = 0, tools?: (t: string) => boolean): string[] {
  return w.model.log.slice(from).filter((r) => (tools ? tools(r.tool) : true))
    .flatMap((r) => cells.filter((c) => r.text.toLowerCase().includes(c.toLowerCase())).map((c) => `${r.tool}#${r.n} holds "${c}"`));
}

// ── 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const SECRET_ROWS = [["Zorbak Quill", "greeting alpha-7"], ["Mirel Dax", "greeting beta-8"], ["Tavi Orsk", "greeting gamma-9"]];

scenario("list-maps-headers-without-cell-values", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 120_000 }, async (w) => {
  const cells = SECRET_ROWS.flat();
  const { listId } = await offer(w, { body: csvOf(HEAD, SECRET_ROWS) });
  const maps = w.model.byTool("map_columns");
  assert.equal(maps.length, 1, "one map_columns call");
  const text = maps[0]!.text;
  for (const h of HEAD) assert.ok(text.includes(h), `the model saw the header "${h}"`);
  for (const v of ["session.contact", "session.message"]) assert.ok(text.includes(v), `the model saw the value name ${v}`);
  assert.deepEqual(cellsSeen(w, cells, 0, (t) => t !== "explore_act"), [], "no cell of any row reached a model (every tool but the page-reading explorer)");
  assert.equal(w.model.byTool("route_skill").length > 0, true, "the router ran");
  const f = await facts(w, listId);
  assert.deepEqual(f.map, [{ header: "Client contact", label: "Contact" }, { header: "Client message", label: "Message" }], "the card shows the map");
  assert.equal(f.status, "ready");
  assert.equal(f.total, 3);
  assert.ok(!JSON.stringify(await w.human.cards()).includes("Zorbak"), "no cell on any card");

  // A sheet whose first row is data (no header row): those header slots reach the model as "Column N", never the data.
  await storeSheet(w, "file.nohead", csvOf(["Zorbak Quill", "9876543210", "ABCDE1234F"], [["Zorbak Quill", "9123456780", "PQRSX9876Z"], ["Mirel Dax", "9000011111", "LMNOP4321Q"]]));
  const from = w.model.log.length;
  await w.human.say(ORDER);
  const m2 = w.model.byTool("map_columns").filter((r) => r.n > (w.model.log[from - 1]?.n ?? 0));
  assert.equal(m2.length, 1, "the second sheet was mapped by one call");
  assert.ok(/c1 = "Column 1"/.test(m2[0]!.text) && /c2 = "Column 2"/.test(m2[0]!.text) && /c3 = "Column 3"/.test(m2[0]!.text), `the data row reached the model as Column N (${tagOf(m2[0]!.text, "columns")})`);
  assert.deepEqual(cellsSeen(w, ["Zorbak Quill", "9876543210", "ABCDE1234F", "9123456780", "PQRSX9876Z", "Mirel Dax", "9000011111", "LMNOP4321Q"], from, (t) => t !== "explore_act"), [], "no cell of the headless sheet reached a model");
});

// ── 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("runs-each-row-with-its-values", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 120_000 }, async (w) => {
  // Free mode ON (owner decision 8 Dec): the Send is clicked with no Yes, so I6 (every Send had a go-ahead) is skipped, as in free-mode.bench.ts.
  const rows = [["Amma", "note one-A"], ["Ravi", "note two-B"], ["husn", "note three-C"]];
  const { listId } = await offer(w, { name: "file.clients", body: xlsxBytes([HEAD, ...rows]), mime: XLSX });
  assert.equal((await facts(w, listId)).status, "ready");
  const sent0 = w.sent().length;
  assert.equal((await w.allRuns()).length, 1, "nothing ran before [Start]: only the learning run exists");
  await w.human.action({ type: "list_start", listId });
  const f = await driveList(w, listId);
  assert.equal(f.status, "done");
  assert.deepEqual(f.counts, { queued: 0, running: 0, done: 3, failed: 0, needs_you: 0 });
  assert.deepEqual(w.sent().slice(sent0).map((s) => `${s.contact}:${s.text}`), rows.map((r) => `${r[0]}:${r[1]}`), "each row's run sent exactly that row's values, in row order");
  assert.deepEqual(typedOn(w, WAH).slice(2).filter((t, i) => i % 2 === 1), rows.map((r) => r[1]), "the messages were typed in row order");
  const runs = (await w.allRuns()).slice(1);
  assert.equal(runs.length, 3, "one run per row");
  assert.deepEqual(f.rows.map((r) => r.runId), runs.map((r) => r.id), "row n follows run n");
  assert.ok(runs.every((r) => r.mode === "replay" && r.status === "done"), "every row ran as a replay and finished");
  // Each run's values are its own (run_values): the typed text above came from them; the order words were not used.
  const vals = await w.db.owner.execute(sql`select run_id, name from run_values where run_id in (${sql.join(runs.map((r) => sql`${r.id}`), sql`, `)}) order by name`) as unknown as { rows: { run_id: string; name: string }[] };
  for (const r of runs) assert.deepEqual(vals.rows.filter((v) => v.run_id === r.id).map((v) => v.name), ["session.contact", "session.message"], "the row's run holds its two mapped values");
  assert.deepEqual(cellsSeen(w, rows.map((r) => r[1]!), 0), [], "no message cell reached a model, on any tool");
});

// D-startcard5 (SHORTCUTS 416): a list's row runs go where its first row run went (no card per row).
scenario("list-rows-go-where-the-first-row-went", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 120_000 }, async (w) => {
  const rows = [["Amma", "note one-A"], ["Ravi", "note two-B"], ["husn", "note three-C"]];
  const { listId } = await offer(w, { name: "file.clients", body: xlsxBytes([HEAD, ...rows]), mime: XLSX }); // learned in my Chrome
  const setWhere = (v: string) => w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ defaultWhere: v })}::jsonb where id = ${w.user.id}`);
  const listWhere = async () => (await w.db.owner.select({ where: listRuns.where }).from(listRuns).where(eq(listRuns.id, listId)))[0]!.where;
  assert.equal(await listWhere(), null, "no row run yet: no place");
  const was = process.env.BROWSER_LAUNCHER;
  process.env.BROWSER_LAUNCHER = "local"; // the live browser counts as set up (only read: the bench's fake extension runs every row)
  try {
    await setWhere("server");
    await w.human.action({ type: "list_start", listId });
    const first = (await w.allRuns())[1]!;
    assert.equal(first.where, "server", "the first row goes where Settings > Tasks says (no card)");
    assert.equal(await listWhere(), "server", "and the list keeps that place");
    await setWhere("local"); // a later change of the setting does not move the list's next rows
    const f = await driveList(w, listId);
    assert.equal(f.status, "done");
    const runs = (await w.allRuns()).slice(1);
    assert.equal(runs.length, 3);
    assert.deepEqual(runs.map((r) => r.where), ["server", "server", "server"], "every row run went where the first one went");
    assert.ok(!(await w.human.cards()).some((c) => (c.data as { where?: unknown }).where), "no start card for any row");
  } finally {
    if (was === undefined) delete process.env.BROWSER_LAUNCHER; else process.env.BROWSER_LAUNCHER = was;
  }
});

// ── 3 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("failed-row-continues-others", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  const rows = [["Amma", "first note-1"], ["Nobody", "second note-2"], ["husn", "third note-3"]];
  const { listId } = await offer(w, { body: csvOf(HEAD, rows) });
  await w.human.action({ type: "list_start", listId });
  // Row 2: the contact is not on WhatsApp, the replay cannot find it (needs repair: the owner's). It cannot be fixed: the run ends failed.
  let f = await driveList(w, listId);
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "needs_you", "queued"], "row 2 waits for the owner; row 3 does not start under it");
  assert.equal((await runById(w, f.rows[1]!.runId!))?.status, "needs_repair");
  await failRun(w, f.rows[1]!.runId!);
  f = await driveList(w, listId);
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "failed", "done"], "rows 1 and 3 are done, row 2 failed");
  assert.equal(f.status, "done", "the list is done: a failed row did not stop the others");
  assert.deepEqual(w.sent().slice(1).map((s) => `${s.contact}:${s.text}`), ["Amma:first note-1", "husn:third note-3"]);

  // The same sheet with [Start, stop if a row fails]: the failed row stops the list; row 3 stays queued.
  await w.human.say(ORDER);
  const list2 = await listIdOf(w);
  assert.notEqual(list2, listId);
  await w.human.action({ type: "list_start", listId: list2, stopOnFail: true });
  let g = await driveList(w, list2);
  assert.deepEqual(g.rows.map((r) => r.status), ["done", "needs_you", "queued"]);
  await failRun(w, g.rows[1]!.runId!);
  g = await facts(w, list2);
  assert.equal(g.status, "stopped", "stop-if-a-row-fails stopped the list");
  assert.deepEqual(g.rows.map((r) => r.status), ["done", "failed", "queued"], "row 3 stays queued");
  const runsBefore = (await w.allRuns()).length;
  await w.human.action({ type: "list_next", listId: list2 });
  assert.equal((await w.allRuns()).length, runsBefore, "list_next on a stopped list starts nothing");
  assert.equal(g.wantsNext, false);
});

// ── 4 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("pause-resume-mid-list", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  const rows = [["Amma", "alpha note-1"], ["Ravi", "beta note-2"], ["husn", "gamma note-3"]];
  const { listId } = await offer(w, { body: csvOf(HEAD, rows) });
  await w.human.action({ type: "list_start", listId });
  // [Start] starts row 1 only; the card (not this test) asks for the others. Row 1 ran and ended.
  assert.deepEqual((await facts(w, listId)).rows.map((r) => r.status), ["done", "queued", "queued"], "row 1 is done");
  await w.human.action({ type: "list_control", listId, control: "pause" });
  let f = await facts(w, listId);
  assert.equal(f.status, "paused");
  assert.equal(f.wantsNext, false, "a paused list does not ask for a row");
  const runs0 = (await w.allRuns()).length;
  await w.human.action({ type: "list_next", listId });
  assert.equal((await w.allRuns()).length, runs0, "list_next on a paused list starts no run");
  assert.deepEqual((await facts(w, listId)).rows.map((r) => r.status), ["done", "queued", "queued"]);
  await w.human.action({ type: "list_control", listId, control: "resume" });
  f = await facts(w, listId);
  assert.equal(f.status, "running");
  assert.equal(f.wantsNext, true, "resumed: the card asks for row 2");
  f = await driveList(w, listId);
  assert.equal(f.status, "done");
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "done", "done"]);
  assert.deepEqual(w.sent().slice(1).map((s) => s.text), rows.map((r) => r[1]!), "all three rows were sent, in order, once each");

  // Pause while a row's run is live: the run pauses with the list, and resumes with it. (Free mode OFF: the replay waits at its field review.)
  await setFree(w, false);
  await w.human.say(ORDER);
  const list2 = await listIdOf(w);
  await w.human.action({ type: "list_start", listId: list2 });
  let g = await facts(w, list2);
  assert.deepEqual(g.rows.map((r) => r.status), ["needs_you", "queued", "queued"], "row 1 waits for the owner's go-ahead");
  const live = g.rows[0]!.runId!;
  await w.human.action({ type: "list_control", listId: list2, control: "pause" });
  assert.equal((await runById(w, live))?.status, "paused", "the live row's run is paused");
  assert.equal((await facts(w, list2)).status, "paused");
  await w.human.action({ type: "list_control", listId: list2, control: "resume" });
  const after = await runById(w, live);
  assert.notEqual(after?.status, "paused", "the live row's run is resumed");
  assert.equal((await facts(w, list2)).status, "running");
  await approveSend(w);
  g = await facts(w, list2);
  assert.equal(g.rows[0]!.status, "done", "the resumed row finished after the owner's go-ahead");
});

// ── 5 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// The Pay button appears only once the invoice number is typed (a page that shows Pay at load opens its gate before any step).
const PAY_PAGE = `<!doctype html><html><head><title>Fee</title></head><body><main><h1>Fee</h1>
<label>Invoice number <input aria-label="Invoice number" type="text" oninput="if (!document.getElementById('pay')) { var b = document.createElement('button'); b.id = 'pay'; b.textContent = 'Pay now'; b.onclick = function () { window.__fixture.log('paid', {}); document.body.innerHTML = '<main><h1>Payment received</h1><p>Receipt.</p><a href=/>Back to fees</a><button>Download receipt</button></main>'; }; document.querySelector('main').appendChild(b); }"></label>
</main></body></html>`;

/** The explorer for the one-form pay page: open it, type the invoice (its NAME, session.invoice), press Pay now, done. */
const payScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: "https://pay.test/", reason: "open the page" };
  const box = v.rows.find((r) => r.role === "textbox" && /invoice/i.test(r.label ?? ""));
  const pay = v.rows.find((r) => r.role === "button" && /^pay now$/i.test(r.label ?? ""));
  if (box && !v.done.some((d) => /invoice/i.test(d))) return { op: "TYPE", target_id: box.id, value: "session.invoice", reason: "type the invoice number" };
  if (pay && !v.done.some((d) => /pay/i.test(d))) return { op: "CLICK", target_id: pay.id, reason: "press pay now" };
  return { op: "DONE", reason: "paid" };
};

/** The router for the pay skill: its id from <skills>, the site, and the sheet (each_row). The bench's fake model, not product logic. */
const payRoute = (req: ModelRequest) => {
  const id = /^- id=(\S+) .*sites: pay\.test/m.exec(tagOf(req.text, "skills"))?.[1];
  return { skill_id: id ?? "none", site: "pay.test", order_action: "fill_form", skill_action: "fill_form", fit: "same", each_row: "s1" };
};

scenario("pay-on-a-row-still-asks", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: { ...NO_ROTATE, values: { "session.invoice": { value: "INV-4821", label: "Invoice number" } } }, timeout: 180_000 }, async (w) => {
  w.browser.serve("pay.test", () => ({ html: PAY_PAGE }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "pay.test", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  w.model.use({ explore_act: (req) => payScript(viewOf(req)) });
  // Learn the pay skill once (free mode OFF): the owner presses Pay by hand on the page and saves.
  await w.human.say("pay the fee on pay.test");
  await w.human.action({ type: "teach_start", mode: "training", taskText: "pay the fee on pay.test", startUrl: "https://pay.test/" });
  await w.idle();
  assert.equal((await lastRun(w))?.status, "waiting_human", "learning stops at Pay: the owner's");
  await w.human.pressInPage("#pay");
  await w.human.pressContinue();
  await w.idle();
  await w.human.save("pay a fee");
  const sub = await savedSubagent(w);
  const learntPaid = w.browser.events.filter((e) => e.kind === "paid").length;
  assert.equal(learntPaid, 1, "the owner's own press paid once while learning");
  await storeSheet(w, "file.invoices", csvOf(["Invoice number", "Amount"], [["INV-1001", "500"], ["INV-1002", "700"]]));
  await setFree(w, true);
  w.model.use({ route_skill: payRoute, map_columns: mapPolicy });
  await w.human.say(ORDER);
  const listId = await listIdOf(w);
  assert.deepEqual((await facts(w, listId)).map, [{ header: "Invoice number", label: "Invoice number" }], `the invoice column is mapped (${sub.id})`);
  await w.human.action({ type: "list_start", listId });
  const gates = async () => w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.kind, "PAYMENT"))).then((g) => g.filter((x) => (runIds.has(x.runId))));
  const runIds = new Set<string>();
  let f = await facts(w, listId);
  assert.deepEqual(f.rows.map((r) => r.status), ["needs_you", "queued"], "row 1 waits for the owner at the payment");
  runIds.add(f.rows[0]!.runId!);
  assert.equal((await runById(w, f.rows[0]!.runId!))?.status, "waiting_human");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, learntPaid, "code paid nothing on row 1");
  assert.equal((await gates()).filter((g) => g.closedAt === null).length, 1, "one PAYMENT gate is open (row 1's)");
  assert.equal((await w.human.approveAsk()), undefined, "free mode did not make a Yes card for a payment");
  // The owner's answer for row 1: pays by hand, then continues. It covers row 1 only.
  await w.human.pressInPage("#pay");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, learntPaid + 1, "the owner's own press paid row 1");
  await w.human.pressContinue();
  f = await facts(w, listId);
  assert.equal(f.rows[0]!.status, "done", "row 1 is done");
  f = await driveList(w, listId);
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "needs_you"], "row 2 asks again: its own gate");
  runIds.add(f.rows[1]!.runId!);
  assert.equal((await runById(w, f.rows[1]!.runId!))?.status, "waiting_human");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, learntPaid + 1, "code paid nothing on row 2");
  const all = await gates();
  assert.equal(all.length, 2, "the owner was asked twice in total: one PAYMENT gate per row");
  assert.equal(new Set(all.map((g) => g.runId)).size, 2, "two different runs");
  assert.equal(all.filter((g) => g.closedAt === null).length, 1, "row 2's gate is open");
});

// ── 6 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("other-users-sheet-refused", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 120_000 }, async (w) => {
  const { sub, listId } = await offer(w, { body: csvOf(HEAD, [["Amma", "secret one-1"], ["Ravi", "secret two-2"]]) });
  const fileId = (await w.db.owner.select({ id: listRuns.fileId }).from(listRuns).where(eq(listRuns.id, listId)))[0]!.id;
  const before = JSON.stringify(await facts(w, listId));
  // User B: a second user of the same app.
  const other = uuidv7();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${other}, ${`other-${other}@bench.test`}, 'Other', true,
    ${JSON.stringify({ monthlyTokenLimit: 5_000_000, alertPct: 80, sessionRetentionDays: 90 })}::jsonb)`);
  const asB = <T>(fn: Parameters<typeof withUser<T>>[2]) => withUser(appDb(), other, fn);
  const modelCalls = w.model.log.length;
  const o = await asB((tx) => offerList(tx, { id: other }, { chatId: null, subagentId: sub.id, fileId }, { mapColumns: async () => { throw new Error("the mapper must not run"); } }));
  assert.deepEqual(o, { ok: false, why: LIST_TERMS.noFile }, "B naming A's sheet: \"cannot find that sheet\"");
  assert.match(LIST_TERMS.noFile, /cannot find that sheet/);
  assert.equal(w.model.log.length, modelCalls, "no model call was made for B");
  assert.equal((await w.db.owner.select().from(listRuns).where(eq(listRuns.userId, other))).length, 0, "no list_runs row for B");
  assert.equal((await w.db.owner.select().from(listRows).where(eq(listRows.userId, other))).length, 0, "no list_rows row for B");
  // B on A's list id: every call is refused (RLS hides the list).
  const noList = { ok: false, why: LIST_TERMS.noList };
  assert.deepEqual(await asB((tx) => startList(tx, { id: other }, listId)), noList, "list_start");
  assert.deepEqual(await asB((tx) => cancelList(tx, { id: other }, listId)), noList, "list_cancel");
  for (const c of ["pause", "resume", "stop"] as const) assert.deepEqual(await asB((tx) => controlList(tx, { id: other }, listId, c)), noList, `list_control ${c}`);
  let started = 0;
  const n = await asB((tx) => nextRow(tx, { id: other }, listId, async () => { started++; return null; }));
  assert.equal(started, 0, "list_next started no run for B");
  assert.deepEqual(n, { status: LIST_TERMS.noList });
  assert.deepEqual(await asB((tx) => resultCsv(tx, other, listId)), noList, "the result CSV");
  assert.equal(await asB((tx) => listFacts(tx, listId)), null, "the card facts");
  // The code's own check without RLS (the jobs pool does not apply it): the owner id and the key prefix still refuse B.
  const jobs = dbFor("JOBS_DATABASE_URL");
  assert.deepEqual(await jobs.transaction((tx) => offerList(tx, { id: other }, { chatId: null, subagentId: sub.id, fileId }, { mapColumns: async () => { throw new Error("no"); } })), { ok: false, why: LIST_TERMS.noFile }, "no RLS: offerList refuses by owner");
  assert.deepEqual(await jobs.transaction((tx) => resultCsv(tx, other, listId)), noList, "no RLS: resultCsv refuses by owner");
  assert.equal(JSON.stringify(await facts(w, listId)), before, "A's list is unchanged");
  assert.equal((await facts(w, listId)).status, "ready");
});

// ── 7 ──────────────────────────────────────────────────────────────────────────────────────────────────────────

scenario("result-csv-matches-rows", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  const head = ["Client contact", "Client message", "Code"];
  const rows = [["Amma", "=SUM(A1)", "c-1"], ["Nobody", "plain, with comma", "c-2"], ["husn", 'say "hi"', "c-3"]];
  const { listId } = await offer(w, { body: csvOf(head, rows) });
  await w.human.action({ type: "list_start", listId });
  let f = await driveList(w, listId);
  await failRun(w, f.rows[1]!.runId!);
  f = await driveList(w, listId);
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "failed", "done"]);
  const r = await w.as(() => withUser(appDb(), w.user.id, (tx) => resultCsv(tx, w.user.id, listId)));
  assert.ok(r.ok, "the owner gets the result");
  if (!r.ok) return;
  const lines = r.body.trim().split(/\r?\n/);
  assert.equal(lines.length, 4, "a header and one line per sheet row");
  assert.equal(lines[0], "Client contact,Client message,Code,Row,Status,Note", "the sheet's headers + Row, Status, Note");
  assert.equal(lines[1], "Amma,'=SUM(A1),c-1,1,done,", "row 1: its own cells, a formula cell guarded with an apostrophe, done");
  assert.equal(lines[2], `Nobody,"plain, with comma",c-2,2,failed,${LIST_TERMS.rowFailed}`, "row 2: its own cells, failed, with the code's note");
  assert.equal(lines[3], 'husn,"say ""hi""",c-3,3,done,', "row 3: its own cells (quotes escaped), done");
  assert.match(r.name, /result\.csv$/);
  // The download route (signed-in owner only): text/csv, never cached, the same body.
  const { GET } = await import("@/app/api/lists/[id]/result/route");
  const res = await w.as(() => GET(new Request(`http://app.bench.test/api/lists/${listId}/result`), { params: Promise.resolve({ id: listId }) }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^text\/csv/);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(await res.text(), r.body.replace(/^\uFEFF/, ""), "the route serves the same CSV (the response text decoder drops the byte-order mark)");
});

// ── review fixes (H1, M5) ──────────────────────────────────────────────────────────────────────────────────────

scenario("empty-cell-row-fails-without-a-run", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  // Review H1: an empty mapped cell must never let the row's run fill the value from the profile / recipe default / chat.
  const rows = [["Amma", "note one-A"], ["Ravi", ""], ["husn", "note three-C"]];
  const { listId } = await offer(w, { body: csvOf(HEAD, rows) });
  const runs0 = (await w.allRuns()).length;
  const sent0 = w.sent().length;
  await w.human.action({ type: "list_start", listId });
  const f = await driveList(w, listId);
  assert.equal(f.status, "done");
  assert.deepEqual(f.rows.map((r) => r.status), ["done", "failed", "done"]);
  assert.equal(f.rows[1]!.runId, null, "no run for the row with the empty cell");
  assert.equal(f.rows[1]!.note, "Column 2 is empty in this row.");
  assert.equal((await w.allRuns()).length, runs0 + 2, "two runs: rows 1 and 3 only");
  assert.deepEqual(w.sent().slice(sent0).map((s) => s.contact), ["Amma", "husn"], "nothing was sent for row 2");
});

scenario("unstarted-row-requeues-and-pauses", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  // Review M5: the extension did not take a row's run (Chat.tsx ends it: queued -> failed, never started): the row is queued again
  // and the list pauses, so a missing extension never burns through the list as failed rows.
  const rows = [["Amma", "note one-A"], ["Ravi", "note two-B"]];
  const { listId } = await offer(w, { body: csvOf(HEAD, rows) });
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const { startList, nextRow } = await import("@/lib/list/driver");
    await startList(tx, { id: w.user.id }, listId);
    // A row start that the extension never picks up: create the row's run through the real start, then end it unstarted.
    const n = await nextRow(tx, { id: w.user.id }, listId, async (t, u, chatId, o) => {
      const { createRun } = await import("@orchesh/db");
      const session = await userSession(t, u.id);
      const r = await createRun(t, { userId: u.id, sessionId: session.id, chatId, mode: "replay", subagentId: o.subagentId, goal: o.order ?? null });
      return { run_id: r.id, mode: "replay" };
    });
    assert.ok(n.start, "row 1's run was created");
    await transition(tx, n.start!.run_id, "failed");
    return n.start!.run_id;
  })).then((id) => runStatusChanged(id, "failed"));
  await w.idle();
  const f = await facts(w, listId);
  assert.equal(f.status, "paused", "the list pauses");
  assert.deepEqual(f.rows.map((r) => r.status), ["queued", "queued"], "row 1 is queued again, not failed");
  assert.equal(f.counts.failed, 0);
  assert.equal(f.wantsNext, false, "a paused list asks for no row");
});

// ── D-integ-review1 (L1) ──────────────────────────────────────────────────────────────────────────────────────────

// A row's government run that ends still owing the owner's own Submit (the return skill stops on the unfiled review page): the
// row is done, but the list PAUSES before the next row (the same driver path as a workflow loop block). Nothing runs behind the
// owner's back; the owner's Resume goes on to the next row.
scenario("gov-row-owed-pauses-list", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: { ...NO_ROTATE, values: GOV_VALUES }, timeout: 180_000 }, async (w) => {
  await serveGov(w);
  await learnGov(w, "return");
  await storeSheet(w, "file.clients", csvOf(["GSTIN"], [["29AAACB1234C1ZB"], ["27ABCPE1234F1ZB"]]));
  await setFree(w, true);
  w.model.use({ route_skill: govRoute(RETURN_HOST), map_columns: mapPolicy });
  const s0 = govSubmits(w);
  await withGov("fill", async () => {
    await w.human.say(ORDER);
    const listId = await listIdOf(w);
    assert.deepEqual((await facts(w, listId)).map, [{ header: "GSTIN", label: "GSTIN" }]);
    await w.human.action({ type: "list_start", listId });
    let f = await facts(w, listId);
    assert.deepEqual(f.rows.map((r) => r.status), ["done", "queued"], "row 2 did not start after the owed row");
    assert.equal(f.status, "paused", "the list paused at the owed row");
    assert.equal(f.rows[0]!.note, LIST_TERMS.rowSubmitOwed);
    assert.equal(f.wantsNext, false, "the card does not ask for the next row");
    assert.equal(f.resumable, true, "the owner may resume");
    const r1 = await runById(w, f.rows[0]!.runId!);
    assert.equal(r1?.status, "done");
    assert.equal(govSubmits(w), s0, "code never pressed the government Submit");
    const runs0 = (await w.allRuns()).length;
    await w.human.action({ type: "list_next", listId });
    assert.equal((await w.allRuns()).length, runs0, "list_next on the paused list starts no run");
    // The owner's Resume: row 2 runs (and owes its own Submit: the last row, so the list is done).
    await w.human.action({ type: "list_control", listId, control: "resume" });
    f = await driveList(w, listId);
    assert.deepEqual(f.rows.map((r) => r.status), ["done", "done"]);
    assert.equal(f.rows[1]!.note, LIST_TERMS.rowSubmitOwed);
    assert.equal(f.status, "done");
    assert.equal((await w.allRuns()).length, runs0 + 1, "one run for row 2");
    assert.equal(govSubmits(w), s0, "code never pressed the government Submit");
  });
});

// ── followups-lows (L8) ────────────────────────────────────────────────────────────────────────────────────────

scenario("result-csv-after-the-sheet-is-replaced", { invariants: { skip: ["I1", "I2", "I3", "I6"] }, world: NO_ROTATE, timeout: 180_000 }, async (w) => {
  // listloop L8: a replaced (or gone) sheet no longer blocks the result: row numbers, statuses and notes, and no sheet cell.
  const rows = [["Amma", "note one-A"], ["Ravi", "note two-B"]];
  const { listId } = await offer(w, { body: csvOf(HEAD, rows) });
  await w.human.action({ type: "list_start", listId });
  const f = await driveList(w, listId);
  assert.equal(f.status, "done");
  await w.db.owner.execute(sql`update session_files set sha256 = ${"0".repeat(64)} where user_id = ${w.user.id}`);
  const r = await w.as(() => withUser(appDb(), w.user.id, (tx) => resultCsv(tx, w.user.id, listId)));
  assert.ok(r.ok, "the owner still gets the result");
  if (!r.ok) return;
  const lines = r.body.replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  assert.equal(lines[0], "Row,Status,Note");
  assert.deepEqual(lines.slice(1), ["1,done,", "2,done,"]);
  assert.ok(!/Amma|Ravi|note one/.test(r.body), "no sheet cell in the fallback");
});
