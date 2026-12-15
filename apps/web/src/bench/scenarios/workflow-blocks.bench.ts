/**
 * D-integ-wf (decided by cloud integrator, 9 Dec 2026): the workflow LOOP block on lane/listloop's driver and the EXTRACT
 * block on the sheet reader, end to end with the real engine, store, listeners and the saved WhatsApp skill replayed on the
 * fake page (as workflows.bench.ts). The first block's skill run "downloads" a file into its stored-file slot (downloads2:
 * the fake extension's start puts it there, as the download route would); the skill block copies its declared file output
 * into the workflow's work session, and later blocks read it by name.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { eq, inArray, insertStoredFile, listRows, listRuns, runs, sessionValues, sql, withUser, workflowRuns, type Tx } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { LIST_TERMS, WORKFLOW_TERMS } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import "@/lib/workflows/listener";
import { setRunStarter, type RunStart } from "@/lib/workflows/executors";
import { plainCsv } from "@/lib/workflows/extract";
import { workflowStore } from "@/lib/workflows/store";
import { savedSubagent, waOrder } from "../harness/flows";
import { GOV_VALUES, govSubmits, learnGov, serveGov, withGov } from "../harness/gov-skills";
import { resumeFromRun } from "@/lib/workflows/engine";
import { apiRun } from "@/lib/api/runs";
import { workflowsJob } from "@/lib/jobs/workflows";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const SKIP = { skip: ["I6" as const] };

const inTx = <T>(w: World, fn: (tx: Tx) => Promise<T>) => w.as(() => withUser(appDb(), w.user.id, fn));
// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};

type Download = { slot: string; name: string; mime: string; type: string; body: string };
const csvFile = (slot: string, head: string[], rows: string[][]): Download => ({ slot, name: `${slot.slice(5)}.csv`, mime: "text/csv", type: "csv", body: plainCsv(head, rows) });

/** A file the run downloaded, as the download route keeps it: a blob under the user's run prefix + a stored_files row in the slot. */
async function downloaded(w: World, runId: string, d: Download): Promise<void> {
  const bytes = Buffer.from(d.body);
  const key = `u/${w.user.id}/r/${runId}/d/${randomUUID()}/${d.slot.slice(5)}.${d.type}`;
  await blobStoreFromEnv().put(key, bytes, d.mime);
  await withUser(appDb(), w.user.id, (tx) => insertStoredFile(tx, {
    userId: w.user.id, runId, stepId: null, slot: d.slot, source: "download", name: d.name, size: bytes.length, mime: d.mime, type: d.type,
    sha256: createHash("sha256").update(bytes).digest("hex"), s3Key: key,
  }));
}

/**
 * The saved WhatsApp skill, free mode on, the fake extension as the run starter. Every run of a "Message who" skill block
 * gets `files` as its downloads; while `ctl.hold` is on, a loop row's run stays queued (the owner's browser never takes it).
 */
async function savedWa(w: World, files: Download[] = [], ctl: { hold: boolean } = { hold: false }): Promise<{ wa: string; started: RunStart[] }> {
  await waOrder(w, WA, { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await setFree(w, true);
  w.browser.events.length = 0;
  const started: RunStart[] = [];
  setRunStarter({
    start: async (_userId, s) => {
      started.push(s);
      if (s.title === "Message who") for (const f of files) await downloaded(w, s.run_id, f);
      if (ctl.hold && s.title === "Message each row") return false;
      await w.ext.start(s as never);
      return true;
    },
  });
  return { wa, started };
}

type Raw = Record<string, unknown>;
const skill = (id: string, wa: string, who: string, text: string, o: Raw = {}): Raw =>
  ({ kind: "skill", id, label: `Message ${who.slice(8)}`, subagentId: wa, inputs: { "session.contact": who, "session.message": text }, outputs: [], onFail: "stop", ...o });
const loop = (id: string, wa: string, over: string, item: string, text: string, o: Raw = {}): Raw =>
  ({ kind: "loop", id, label: "Message each row", subagentId: wa, over, itemAs: item, inputs: { "session.contact": item, "session.message": text }, outputs: [], onFail: "stop", ...o });
const extract = (id: string, from: string, as: string, o: Raw = {}): Raw => ({ kind: "extract", id, label: `Read ${from.slice(5)}`, from, as, inputs: {}, onFail: "stop", ...o });

const SV = ["session.who", "session.text", "session.text2"];
const VALUES = { "session.who": "chinnu", "session.text": "hi", "session.text2": "hello" };
const make = (w: World, name: string, blocks: Raw[]) =>
  inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name, definition: { blocks, startValues: SV }, schedule: null } as never));
const start = async (w: World, workflowId: string) => {
  const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: VALUES }));
  await w.idle();
  return workflowRunId;
};
const view = async (w: World, id: string) => (await inTx(w, (tx) => workflowStore.run(tx, id)))!;
const sent = (w: World) => w.sent().map((x) => `${x.contact}:${x.text}`);
const notes = (v: Awaited<ReturnType<typeof view>>) => JSON.stringify(v.blocks.map((b) => [b.status, b.note]));
const listsOf = async (w: World, workflowRunId: string) => {
  const [r] = await w.db.owner.select({ sessionId: workflowRuns.sessionId }).from(workflowRuns).where(eq(workflowRuns.id, workflowRunId));
  return w.db.owner.select().from(listRuns).where(eq(listRuns.sessionId, r!.sessionId));
};

scenario("workflow-loop-runs-skill-per-row", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const clients = csvFile("file.clients", ["Contact"], [["chinnu"], ["husn"]]);
  const { wa, started } = await savedWa(w, [clients]);
  const { workflowId } = await make(w, "Message every client", [
    skill("b1", wa, "session.who", "session.text", { outputs: ["file.clients"] }),
    loop("b2", wa, "file.clients", "session.item", "session.text2"),
  ]);
  const id = await start(w, workflowId);
  const v = await view(w, id);
  assert.equal(v.status, "done", notes(v));
  assert.deepEqual(v.blocks.map((b) => b.status), ["done", "done"]);
  assert.equal(v.blocks[1]!.note, "All 2 rows are done.");
  assert.deepEqual(sent(w), ["chinnu:hi", "chinnu:hello", "husn:hello"], "block 1, then ONE skill run per row, in row order, each with its row's cell");
  assert.equal(started.length, 3, "three runs: the skill block's and one per row");
  const rs = await w.allRuns();
  const rowRuns = started.slice(1).map((s) => rs.find((r) => r.id === s.run_id)!);
  assert.ok(rowRuns.every((r) => r.status === "done" && r.mode === "replay"), "each row is a normal replay run of the skill");
  assert.ok(rowRuns[1]!.createdAt >= rowRuns[0]!.endedAt!, "one row at a time: row 2 was made after row 1 ended");
  // The list is listloop's own (same tables, same driver): done, two rows done, and no cell in it (R2).
  const lists = await listsOf(w, id);
  assert.equal(lists.length, 1);
  assert.equal(lists[0]!.status, "done");
  assert.equal(lists[0]!.stopOnFail, true, "onFail stop = stop on a failed row");
  const rows = await w.db.owner.select().from(listRows).where(eq(listRows.listId, lists[0]!.id));
  assert.deepEqual(rows.map((r) => r.status).sort(), ["done", "done"]);
  assert.doesNotMatch(JSON.stringify({ lists, rows, v }), /husn/, "no cell value in the list tables or the workflow run");
});

scenario("workflow-extract-hands-values-on", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const report = csvFile("file.report", ["Name", "Contact"], [["First client", "chinnu"], ["Second client", "husn"]]);
  const boss = csvFile("file.boss", ["Who to tell"], [["husn"]]);
  const { wa } = await savedWa(w, [report, boss]);
  const { workflowId } = await make(w, "Read and message", [
    skill("b1", wa, "session.who", "session.text", { outputs: ["file.report", "file.boss"] }),
    extract("b2", "file.boss", "session.boss"),
    skill("b3", wa, "session.boss", "session.text"),
    extract("b4", "file.report", "file.people"),
    loop("b5", wa, "file.people", "session.person", "session.text2"),
  ]);
  const id = await start(w, workflowId);
  const v = await view(w, id);
  assert.equal(v.status, "done", notes(v));
  assert.deepEqual(v.blocks.map((b) => b.note?.slice(0, 40)), [
    v.blocks[0]!.note?.slice(0, 40), "Saved the value.", v.blocks[2]!.note?.slice(0, 40), "Saved a table of 2 rows and 2 columns.", "All 2 rows are done.",
  ]);
  assert.deepEqual(sent(w), ["chinnu:hi", "husn:hi", "chinnu:hello", "husn:hello"],
    "the one-cell file became session.boss for block 3; the two-column table went over its Contact column (named like the skill's value)");
  // The extracted value sits in the vault by name, encrypted (never in a note).
  const [r] = await w.db.owner.select({ sessionId: workflowRuns.sessionId }).from(workflowRuns).where(eq(workflowRuns.id, id));
  const vals = await w.db.owner.select().from(sessionValues).where(eq(sessionValues.sessionId, r!.sessionId));
  assert.ok(vals.some((x) => x.name === "session.boss"));
  assert.doesNotMatch(JSON.stringify(vals), /husn/, "the value is stored encrypted");
  assert.doesNotMatch(notes(v), /husn|chinnu/, "no note holds a value");
});

scenario("workflow-loop-extract-fail-closed", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const files = [
    csvFile("file.many", ["Contact"], [["chinnu"], ["husn"]]),
    csvFile("file.gaps", ["Contact", "Note"], [["chinnu", "a"], ["", "b"], ["husn", "c"]]),
    csvFile("file.wide", ["Name", "Phone"], [["a", "1"]]),
    { slot: "file.scan", name: "scan.pdf", mime: "application/pdf", type: "pdf", body: "%PDF-1.4 canary" },
  ];
  const ctl = { hold: false };
  const { wa, started } = await savedWa(w, files, ctl);
  const outs = { outputs: files.map((f) => f.slot) };
  // 1. Extract a two-cell table into ONE value: refused, nothing saved, the next block never runs.
  let wf = await make(w, "One value from many", [skill("b1", wa, "session.who", "session.text", outs), extract("b2", "file.many", "session.boss"), skill("b3", wa, "session.boss", "session.text")]);
  let v = await view(w, await start(w, wf.workflowId));
  assert.equal(v.status, "failed", notes(v));
  assert.deepEqual(v.blocks.map((b) => b.status), ["done", "failed", "skipped"]);
  assert.match(v.blocks[1]!.note ?? "", /more than one cell/);
  // 2. A PDF is not a table; a two-column table with no column named like the item: both fail before any row runs
  //    (onFail continue: the workflow goes on to a row-checked loop).
  // 3. A row with an empty cell fails on listloop's cell check (no run for it); the other rows run; the block fails with
  //    counts; onFail continue goes on.
  w.browser.events.length = 0;
  wf = await make(w, "Bad inputs", [
    skill("b1", wa, "session.who", "session.text", outs),
    extract("b2", "file.scan", "file.table", { onFail: "continue" }),
    loop("b3", wa, "file.wide", "session.item", "session.text2", { onFail: "continue" }),
    loop("b4", wa, "file.gaps", "session.item", "session.text2", { onFail: "continue" }),
  ]);
  const before = started.length;
  v = await view(w, await start(w, wf.workflowId));
  assert.equal(v.status, "done", notes(v));
  assert.deepEqual(v.blocks.map((b) => b.status), ["done", "failed", "failed", "failed"]);
  assert.match(v.blocks[1]!.note ?? "", /not a table/);
  assert.match(v.blocks[2]!.note ?? "", /no column is named like session\.item/);
  assert.equal(v.blocks[3]!.note, "1 of 3 rows did not finish.");
  assert.deepEqual(sent(w), ["chinnu:hi", "chinnu:hello", "husn:hello"], "only the good rows ran");
  assert.equal(started.length - before, 3, "no run for the refused blocks or the empty row");
  // 4. A row's run is stopped by the owner: the block ends stopped, the list stops, no next row starts.
  w.browser.events.length = 0;
  ctl.hold = true;
  wf = await make(w, "Stopped row", [skill("b1", wa, "session.who", "session.text", outs), loop("b2", wa, "file.many", "session.item", "session.text2")]);
  const id = await start(w, wf.workflowId);
  v = await view(w, id);
  assert.equal(v.status, "running", `row 1's run waits in the queue: ${notes(v)}`);
  await w.human.action({ type: "run_stop", runId: v.blocks[1]!.runIds![0]! });
  await w.idle();
  v = await view(w, id);
  assert.equal(v.status, "failed", notes(v));
  assert.equal(v.blocks[1]!.outcome, "stopped");
  const lists = await listsOf(w, id);
  assert.equal(lists[0]!.status, "stopped");
  assert.deepEqual(sent(w), ["chinnu:hi"], "no row of the stopped list ran");
});

// ── D-integ-review1: a government run owes the owner's Submit only when it holds or meets one ──────────────────────────────

const GOV_WORLD = { ...NO_ROTATE, values: GOV_VALUES };
const checks = (w: World) => w.browser.events.filter((e) => e.kind === "checked").length;

/** The fake extension starts every block's run; the run of the block labelled `fileFrom` also "downloads" `file`. */
function govStarter(w: World, fileFrom: string, file: Download): RunStart[] {
  const started: RunStart[] = [];
  setRunStarter({
    start: async (_userId, s) => {
      started.push(s);
      if (s.title === fileFrom) await downloaded(w, s.run_id, file);
      await w.ext.start(s as never);
      return true;
    },
  });
  return started;
}

const govFlow = (w: World, name: string, blocks: Raw[], startValues: string[]) =>
  inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name, definition: { blocks, startValues }, schedule: null } as never));

// H1: a READ-ONLY government skill (check an ARN) is a done skill block and a done loop row: it owes no Submit.
scenario("workflow-gov-read-only-skill-and-loop-done", { world: GOV_WORLD, invariants: SKIP, timeout: 180_000 }, async (w) => {
  await serveGov(w);
  const status = await learnGov(w, "status");
  await setFree(w, true);
  const c0 = checks(w);
  const started = govStarter(w, "Check one", csvFile("file.arns", ["ARN"], [["AA0799000201"], ["AA0799000202"]]));
  try {
    const { workflowId } = await govFlow(w, "Check every ARN", [
      { kind: "skill", id: "b1", label: "Check one", subagentId: status, inputs: { "session.arn": "session.a" }, outputs: ["file.arns"], onFail: "stop" },
      { kind: "loop", id: "b2", label: "Check each", subagentId: status, over: "file.arns", itemAs: "session.item", inputs: { "session.arn": "session.item" }, outputs: [], onFail: "stop" },
    ], ["session.a"]);
    const id = await withGov("fill", async () => {
      const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.a": "AA0799000200" } }));
      await w.idle();
      return workflowRunId;
    });
    const v = await view(w, id);
    assert.equal(v.status, "done", notes(v));
    assert.deepEqual(v.blocks.map((b) => b.status), ["done", "done"]);
    assert.equal(v.blocks[1]!.note, "All 2 rows are done.");
    assert.equal(checks(w) - c0, 3, "the skill block and both rows checked a status");
    const kids = await w.db.owner.select({ status: runs.status, owed: runs.govSubmitOwed }).from(runs).where(inArray(runs.id, started.map((s) => s.run_id)));
    assert.equal(kids.length, 3);
    assert.ok(kids.every((k) => k.status === "done" && !k.owed), `no run owes a Submit: ${JSON.stringify(kids)}`);
    const lists = await listsOf(w, id);
    assert.equal(lists[0]!.status, "done");
    assert.deepEqual((await w.db.owner.select().from(listRows).where(eq(listRows.listId, lists[0]!.id))).map((r) => r.status), ["done", "done"]);
    assert.equal((await inTx(w, (tx) => apiRun(tx, id))).status, "done", "the API says done");
  } finally {
    setRunStarter(null);
  }
});

// M1 + L1: a loop row's government run that ends still owing the owner's Submit holds the loop block (onFail continue too): the
// list pauses at that row, no next row and no later block start. Once that row's Submit is recorded, the list goes on.
scenario("workflow-gov-loop-row-owed-holds", { world: GOV_WORLD, invariants: SKIP, timeout: 240_000 }, async (w) => {
  await serveGov(w);
  const status = await learnGov(w, "status");
  const ret = await learnGov(w, "return");
  await setFree(w, true);
  const c0 = checks(w);
  const s0 = govSubmits(w);
  const started = govStarter(w, "Check one", csvFile("file.gstins", ["GSTIN"], [["29AAACB1234C1ZB"], ["27ABCPE1234F1ZB"]]));
  try {
    const { workflowId } = await govFlow(w, "Prepare every return", [
      { kind: "skill", id: "b1", label: "Check one", subagentId: status, inputs: { "session.arn": "session.a" }, outputs: ["file.gstins"], onFail: "stop" },
      { kind: "loop", id: "b2", label: "Prepare each", subagentId: ret, over: "file.gstins", itemAs: "session.item", inputs: { "session.gstin": "session.item" }, outputs: [], onFail: "continue" },
      { kind: "skill", id: "b3", label: "Check again", subagentId: status, inputs: { "session.arn": "session.a" }, outputs: [], onFail: "continue" },
    ], ["session.a"]);
    const id = await withGov("fill", async () => {
      const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.a": "AA0799000200" } }));
      await w.idle();
      return workflowRunId;
    });
    let v = await view(w, id);
    assert.equal(v.status, "waiting_owner", notes(v));
    assert.deepEqual(v.blocks.map((b) => b.status), ["done", "waiting_owner", "pending"], "onFail continue does not step past an owed Submit");
    assert.equal(v.blocks[1]!.note, WORKFLOW_TERMS.submitOwed);
    const lists = await listsOf(w, id);
    assert.equal(lists[0]!.status, "paused", "the driver paused the list at the owed row");
    const rows = async () => (await w.db.owner.select().from(listRows).where(eq(listRows.listId, lists[0]!.id))).sort((a, b) => a.idx - b.idx);
    let rs = await rows();
    assert.deepEqual(rs.map((r) => r.status), ["done", "queued"], "row 2 did not start");
    assert.equal(rs[0]!.note, LIST_TERMS.rowSubmitOwed);
    assert.equal(started.length, 2, "the skill block's run and row 1's only");
    assert.equal(checks(w) - c0, 1, "block 3 never ran");
    assert.equal(govSubmits(w), s0, "code never pressed the government Submit");
    assert.equal((await inTx(w, (tx) => apiRun(tx, id))).status, "needs_owner");
    // D-integ-review2 (LOW-1): the sweep leaves a block held for an owed Submit alone (no work each tick).
    assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date()), /swept 0/);
    assert.equal((await view(w, id)).status, "waiting_owner");

    // The owner's Submit for row 1 is recorded: the block finishes that row and row 2 runs, which holds again (its own Submit).
    const done = async (runId: string) => {
      await w.db.owner.update(runs).set({ ownerSubmitAt: new Date() }).where(eq(runs.id, runId));
      await withGov("fill", async () => { await inTx(w, (tx) => resumeFromRun(tx, id)); await w.idle(); });
    };
    await done(rs[0]!.runId!);
    v = await view(w, id);
    rs = await rows();
    assert.deepEqual(rs.map((r) => r.status), ["done", "done"], notes(v));
    assert.deepEqual(v.blocks.map((b) => b.status), ["done", "waiting_owner", "pending"], "row 2 owes its own Submit: held again");
    assert.equal(started.length, 3);
    await done(rs[1]!.runId!);
    v = await view(w, id);
    assert.equal(v.status, "done", notes(v));
    assert.deepEqual(v.blocks.map((b) => b.status), ["done", "done", "done"]);
    assert.equal(checks(w) - c0, 2, "block 3 ran once every row's Submit was recorded");
    assert.equal(govSubmits(w), s0, "code never pressed the government Submit");
  } finally {
    setRunStarter(null);
  }
});
