/**
 * #5 WORKFLOWS bench (D-wf1, 8 Dec 2026): saved skills chained into one workflow. The skills are the real saved WhatsApp
 * and YouTube skills of the bench world, replayed by the real engine on the fake pages; the workflow engine, the store, the
 * jobs tick and the resume listener are the real ones. The queued run is started by the fake extension (the run starter
 * seam), exactly as the owner's browser would. Every row fails without its fix (the proof is in the lane report).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, sql, withUser, workflowRuns, workflows, workflowVersions, type Tx } from "@orchesh/db";
import { appDb } from "@/lib/db";
import "@/lib/workflows/listener";
import { setRunStarter } from "@/lib/workflows/executors";
import { workflowsJob } from "@/lib/jobs/workflows";
import { setEngineDeps } from "@/lib/workflows/engine";
import { workflowStore } from "@/lib/workflows/store";
import { savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const YT = "play husn song on youtube";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const SKIP = { skip: ["I6"] } as const;

const inTx = <T>(w: World, fn: (tx: Tx) => Promise<T>) => w.as(() => withUser(appDb(), w.user.id, fn));
const setFree = (w: World, on: boolean) =>
  w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);

/** The two saved skills (WhatsApp: session.contact + session.message; YouTube: session.search_query), free mode on, the starter = the fake extension. */
async function twoSkills(w: World, o: { start?: boolean } = {}): Promise<{ wa: string; yt: string }> {
  await waOrder(w, WA, { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await w.human.newChat();
  await ytOrder(w, YT, { save: "play a song" });
  const yt = (await savedSubagent(w)).id;
  await setFree(w, true);
  w.browser.events.length = 0; // only what the workflow does is counted from here
  if (o.start !== false) {
    setRunStarter({ start: async (_userId, s) => { process.stderr.write(`START ${JSON.stringify(s)}\n`); const r = await w.ext.start(s as never); process.stderr.write(`REPLY ${JSON.stringify(r)}\n`); return true; } });
  }
  return { wa, yt };
}

type Raw = Record<string, unknown>;
const skill = (id: string, label: string, subagentId: string, inputs: Record<string, string>, o: Raw = {}): Raw =>
  ({ kind: "skill", id, label, subagentId, inputs, outputs: [], onFail: "stop", ...o });
const waBlock = (id: string, wa: string, o: Raw = {}) => skill(id, "Message the contact", wa, { "session.contact": "session.who", "session.message": "session.text" }, o);
const ytBlock = (id: string, yt: string, o: Raw = {}) => skill(id, "Play the song", yt, { "session.search_query": "session.song" }, o);
const START = ["session.who", "session.text", "session.song"];
const VALUES = { "session.who": "chinnu", "session.text": "hi", "session.song": "husn song" };

const make = (w: World, name: string, blocks: Raw[], o: { schedule?: string | null; startValues?: string[] } = {}) =>
  inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name, definition: { blocks, startValues: o.startValues ?? START }, schedule: o.schedule ?? null } as never));
const start = async (w: World, workflowId: string, values: Record<string, string> = VALUES) => {
  const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values }));
  await w.idle();
  return workflowRunId;
};
const view = async (w: World, id: string) => (await inTx(w, (tx) => workflowStore.run(tx, id)))!;
const statuses = (v: Awaited<ReturnType<typeof view>>) => v.blocks.map((b) => b.status);
const evIndex = (w: World, kind: string, host: string) => w.browser.events.findIndex((e) => e.kind === kind && new URL(e.url).host === host);
const ytTyped = (w: World) => w.typed("youtube.test").map((t) => t.text);

scenario("workflow-chains-two-skills-by-name", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  const { workflowId } = await make(w, "Message then play", [waBlock("b1", s.wa), ytBlock("b2", s.yt)]);
  const id = await start(w, workflowId);
  process.stderr.write(`DBG ${JSON.stringify((await w.allRuns()).map((r) => [r.mode, r.status, r.outcome]))} ${JSON.stringify(w.ext.acts.slice(-6))} ${JSON.stringify((await w.allRuns()).at(-1)!.loopState).slice(0, 1500)} ${JSON.stringify(await w.db.owner.execute(sql`select * from run_steps order by created_at desc limit 2`)).slice(0, 800)}\n`);
  const v = await view(w, id);
  assert.equal(v.status, "done", `the workflow ended done: ${JSON.stringify(v.blocks.map((b) => [b.status, b.note]))}`);
  assert.deepEqual(statuses(v), ["done", "done"], "both blocks done");
  assert.deepEqual(w.sent().map((x) => [x.contact, x.text]), [["chinnu", "hi"]], "the first skill sent hi to chinnu, by the names it was given");
  assert.deepEqual(ytTyped(w), ["husn song"], "the second skill typed the song, by name");
  const sentAt = evIndex(w, "sent", "whatsapp.test");
  const typedAt = evIndex(w, "typed", "youtube.test");
  assert.ok(sentAt >= 0 && typedAt > sentAt, "the second skill started after the first one's Send");
  const runIds = v.blocks.map((b) => b.runIds?.[0]);
  assert.ok(runIds[0] && runIds[1] && runIds[0] !== runIds[1], "each block started its own skill run");
  const rs = await w.allRuns();
  const [r1, r2] = runIds.map((rid) => rs.find((r) => r.id === rid)!);
  assert.equal(r1!.status, "done");
  assert.equal(r2!.status, "done");
  assert.ok(r2!.createdAt >= r1!.endedAt!, "the second run was made only after the first one ended");
});

scenario("workflow-output-feeds-next-block", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  // Block 1 makes `session.message` (its own value of the run); block 2 types THAT name into YouTube's search box.
  // `session.message` is not a start value: only block 1's declared output can supply it.
  const { workflowId } = await make(w, "Say it, then search it", [
    waBlock("b1", s.wa, { outputs: ["session.message"] }),
    skill("b2", "Search what was said", s.yt, { "session.search_query": "session.message" }),
  ], { startValues: ["session.who", "session.text"] });
  const id = await start(w, workflowId, { "session.who": "chinnu", "session.text": "hi" });
  const v = await view(w, id);
  assert.deepEqual(statuses(v), ["done", "done"], JSON.stringify(v.blocks.map((b) => b.note)));
  assert.deepEqual(ytTyped(w), ["hi"], "the fake site was typed the first block's output, by its name");
  // A block may make only what it declares: the same chain without the declaration leaves block 2 with no value.
  const { workflowId: bad } = await make(w, "Search what was said (undeclared)", [
    waBlock("b1", s.wa),
    skill("b2", "Search what was said", s.yt, { "session.search_query": "session.message" }),
  ], { startValues: ["session.who", "session.text"] }).catch((e: Error) => ({ workflowId: "", error: e.message }));
  assert.equal(bad, "", "an input that no earlier block or start value makes is refused when the workflow is saved");
});

scenario("workflow-block-fail-stops-or-continues", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  // A block with no value for its input fails ("The value session.who is missing."). Nothing is given for session.who.
  const give = { "session.text": "hi", "session.song": "husn song" };
  // onFail stop: the run fails, the later block is skipped, the site is never touched.
  const stop = await make(w, "Stops", [waBlock("b1", s.wa, { onFail: "stop" }), ytBlock("b2", s.yt)]);
  let v = await view(w, await start(w, stop.workflowId, give));
  assert.equal(v.status, "failed", "a failed block with onFail stop fails the workflow");
  assert.deepEqual(statuses(v), ["failed", "skipped"], "the later block was skipped");
  assert.match(v.blocks[0]!.note ?? "", /session\.who/, "the note names the missing value");
  assert.deepEqual(ytTyped(w), [], "the second skill never ran");
  // onFail continue: the next block runs and the workflow ends done.
  const go = await make(w, "Continues", [waBlock("b1", s.wa, { onFail: "continue" }), ytBlock("b2", s.yt)]);
  v = await view(w, await start(w, go.workflowId, give));
  assert.equal(v.status, "done", "a failed block with onFail continue goes on");
  assert.deepEqual(statuses(v), ["failed", "done"]);
  assert.deepEqual(ytTyped(w), ["husn song"], "the second skill ran");
  // A condition on the failed outcome: failed -> end; and when the block did not fail -> next.
  const cond = await make(w, "Branches", [
    waBlock("b1", s.wa, { onFail: "continue" }),
    { kind: "condition", id: "bc1", label: "Did it fail?", block: "b1", is: "failed", then: "end", else: "next", inputs: {}, onFail: "stop" },
    ytBlock("b2", s.yt),
  ]);
  w.browser.events.length = 0;
  v = await view(w, await start(w, cond.workflowId, give));
  assert.equal(v.status, "done");
  assert.deepEqual(statuses(v), ["failed", "done", "skipped"], "failed -> the condition ended the workflow; the last block was skipped");
  assert.deepEqual(ytTyped(w), [], "the last skill did not run");
  v = await view(w, await start(w, cond.workflowId, VALUES));
  assert.deepEqual(statuses(v), ["done", "done", "done"], "not failed -> the condition went on and the last block ran");
  assert.deepEqual(ytTyped(w), ["husn song"]);
  // A skill run that is stopped (not only a missing value): its block fails as "stopped" and onFail stop ends the workflow.
  setRunStarter({ start: async () => false }); // the run stays queued
  const sp = await make(w, "Stopped run", [waBlock("b1", s.wa), ytBlock("b2", s.yt)]);
  const id = await start(w, sp.workflowId);
  v = await view(w, id);
  assert.equal(v.status, "running", "the block waits for its queued skill run");
  await w.human.action({ type: "run_stop", runId: v.blocks[0]!.runIds![0]! });
  await w.idle();
  v = await view(w, id);
  assert.equal(v.status, "failed", "the stopped skill run failed its block, and the workflow");
  assert.equal(v.blocks[0]!.outcome, "stopped");
  assert.equal(v.blocks[1]!.status, "skipped");
});

scenario("workflow-signed-version", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  const blocks = [ytBlock("b1", s.yt)];
  const { workflowId, version } = await make(w, "Signed", blocks, { startValues: ["session.song"] });
  assert.equal(version, 1);
  const v2 = await inTx(w, (tx) => workflowStore.update(tx, w.user.id, workflowId, { name: "Signed", definition: { blocks: [{ ...blocks[0], label: "Play it" }], startValues: ["session.song"] }, schedule: null } as never));
  assert.equal(v2.version, 2, "a save makes version 2");
  const rows = await w.db.owner.select().from(workflowVersions).where(eq(workflowVersions.workflowId, workflowId)).orderBy(workflowVersions.version);
  assert.deepEqual(rows.map((r) => [r.version, r.status]), [[1, "retired"], [2, "approved"]], "the newer version is the live one");
  assert.ok(rows.every((r) => r.kmsSignature && r.contentHash), "both versions are hashed and signed");
  const ok = await start(w, workflowId, { "session.song": "husn song" });
  assert.equal((await view(w, ok)).version, 2, "a run uses the live signed version");
  assert.deepEqual(ytTyped(w), ["husn song"]);
  // Tamper 1: the stored definition changes after signing (owner db update): the start is refused, nothing is made.
  const before = (await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId))).length;
  const live = rows[1]!;
  await w.db.owner.execute(sql`update workflow_versions set definition = jsonb_set(definition, '{blocks,0,label}', '"Pay the fee"') where id = ${live.id}`);
  await assert.rejects(inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.song": "x y" } })), /did not pass its check/);
  assert.equal((await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId))).length, before, "no run was made");
  // Tamper 2: the definition is put back but the signature is another version's: refused too (the signature is checked).
  await w.db.owner.update(workflowVersions).set({ definition: live.definition }).where(eq(workflowVersions.id, live.id));
  await w.db.owner.update(workflowVersions).set({ kmsSignature: rows[0]!.kmsSignature }).where(eq(workflowVersions.id, live.id));
  await assert.rejects(inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.song": "x y" } })), /did not pass its check/);
  // Put right: it runs again.
  await w.db.owner.update(workflowVersions).set({ kmsSignature: live.kmsSignature }).where(eq(workflowVersions.id, live.id));
  const again = await start(w, workflowId, { "session.song": "husn song" });
  assert.equal((await view(w, again)).status, "done");
});

scenario("schedule-runs-workflow", { world: { ...NO_ROTATE, values: { "session.song": { value: "husn song", label: "Song" } } }, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  const { workflowId } = await make(w, "Every morning", [skill("b1", "Play the song", s.yt, { "session.search_query": "session.song" })], { schedule: "30 9 * * *", startValues: ["session.song"] });
  const [row] = await w.db.owner.select().from(workflows).where(eq(workflows.id, workflowId));
  const due = row!.nextDueAt!;
  assert.ok(due.getTime() > Date.now(), "the first due time is in the future");
  assert.deepEqual([due.getUTCHours(), due.getUTCMinutes()], [4, 0], "09:30 in Asia/Kolkata is 04:00 UTC");
  const runsOf = () => w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId));
  // Before it is due: nothing starts.
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date(due.getTime() - 60_000)), /started 0/);
  assert.equal((await runsOf()).length, 0);
  // Due: the tick starts a run as its owner, trigger "schedule", and moves next_due_at one day on.
  const at = new Date(due.getTime() + 60_000);
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => at), /started 1/);
  await w.idle();
  const [run] = await runsOf();
  assert.equal(run?.trigger, "schedule");
  assert.equal(run?.userId, w.user.id, "the run is the owner's");
  assert.equal(run?.status, "done");
  assert.deepEqual(ytTyped(w), ["husn song"], "the scheduled run typed the owner's saved value (read by name)");
  const [after] = await w.db.owner.select().from(workflows).where(eq(workflows.id, workflowId));
  assert.equal(after!.nextDueAt!.getTime() - due.getTime(), 86_400_000, "next_due_at moved to the same India time tomorrow");
  // The same minute again: no second run.
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => at), /started 0/);
  assert.equal((await runsOf()).length, 1);
  // A line that is not valid is refused when it is saved.
  await assert.rejects(make(w, "Bad line", [skill("b1", "x", s.yt, { "session.search_query": "session.song" })], { schedule: "61 9 * * *", startValues: ["session.song"] }), /minute must be from 0 to 59/);
});

// ── more rows of the same lane ─────────────────────────────────────────────────────────────────────────────────

scenario("workflow-wait-block-waits-then-goes-on", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  const { workflowId } = await make(w, "Wait", [{ kind: "wait", id: "bw1", label: "Wait half an hour", minutes: 30, inputs: {}, onFail: "stop" }, ytBlock("b2", s.yt)]);
  const id = await start(w, workflowId);
  let v = await view(w, id);
  assert.deepEqual(statuses(v), ["running", "pending"], "the wait block holds the workflow");
  assert.deepEqual(ytTyped(w), []);
  const until = new Date(v.blocks[0]!.until!);
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date(until.getTime() - 60_000)), /woke 0/, "not yet");
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date(until.getTime() + 60_000)), /woke 1/, "the tick wakes it");
  await w.idle();
  v = await view(w, id);
  assert.deepEqual(statuses(v), ["done", "done"]);
  assert.deepEqual(ytTyped(w), ["husn song"]);
});

scenario("workflow-other-owner-cannot-see-or-start-it", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const s = await twoSkills(w);
  const { workflowId } = await make(w, "Mine", [ytBlock("b1", s.yt)], { startValues: ["session.song"] });
  const other = "00000000-0000-4000-8000-000000000001";
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${other}, 'other@bench.test', 'Other', true)`);
  await withUser(appDb(), other, async (tx) => {
    assert.equal(await workflowStore.get(tx, workflowId), null, "RLS: not found");
    assert.deepEqual(await workflowStore.list(tx), []);
    await assert.rejects(workflowStore.start(tx, other, workflowId, { trigger: "manual", values: {} }), /not found/i);
    await assert.rejects(workflowStore.update(tx, other, workflowId, { name: "x", definition: { blocks: [ytBlock("b1", s.yt)], startValues: ["session.song"] }, schedule: null } as never), /not found/i);
  });
  assert.equal(setEngineDeps === undefined, false);
});
