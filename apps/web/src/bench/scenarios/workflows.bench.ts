/**
 * #5 WORKFLOWS bench (D-wf1, 8 Dec 2026): saved skills chained into one workflow. The skill is the real saved WhatsApp skill
 * of the bench world (session.contact + session.message), replayed by the real engine on the fake page; the workflow engine,
 * the store, the jobs tick and the resume listener are the real ones. The queued run is started by the fake extension (the run
 * starter seam), exactly as the owner's browser would. Every row fails without its fix (the proof is in the lane report).
 * (The YouTube skill is not used: its replay ends in needs_repair in this world for a reason that is not this lane's.)
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, sql, withUser, workflowRuns, workflows, workflowVersions, type Tx } from "@orchesh/db";
import { appDb } from "@/lib/db";
import "@/lib/workflows/listener";
import { setRunStarter } from "@/lib/workflows/executors";
import { workflowsJob } from "@/lib/jobs/workflows";
import { workflowStore } from "@/lib/workflows/store";
import { savedSubagent, waOrder } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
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

/** The saved WhatsApp skill; free mode on (the replay sends by itself); the run starter = the fake extension. */
async function savedWa(w: World): Promise<string> {
  await waOrder(w, WA, { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await setFree(w, true);
  w.browser.events.length = 0; // only what the workflow does is counted from here
  setRunStarter({ start: async (_userId, s) => { await w.ext.start(s as never); return true; } });
  return wa;
}

type Raw = Record<string, unknown>;
const skill = (id: string, label: string, subagentId: string, inputs: Record<string, string>, o: Raw = {}): Raw =>
  ({ kind: "skill", id, label, subagentId, inputs, outputs: [], onFail: "stop", ...o });
/** Message `who` with `text` (names of start values). */
const msg = (id: string, wa: string, who: string, text: string, o: Raw = {}) =>
  skill(id, `Message ${who.replace("session.", "")}`, wa, { "session.contact": who, "session.message": text }, o);
const START = ["session.who", "session.text", "session.who2", "session.text2"];
const VALUES = { "session.who": "chinnu", "session.text": "hi", "session.who2": "husn", "session.text2": "hello" };

const make = (w: World, name: string, blocks: Raw[], o: { schedule?: string | null; startValues?: string[] } = {}) =>
  inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name, definition: { blocks, startValues: o.startValues ?? START }, schedule: o.schedule ?? null } as never));
const start = async (w: World, workflowId: string, values: Record<string, string> = VALUES) => {
  const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values }));
  await w.idle();
  return workflowRunId;
};
const view = async (w: World, id: string) => (await inTx(w, (tx) => workflowStore.run(tx, id)))!;
const statuses = (v: Awaited<ReturnType<typeof view>>) => v.blocks.map((b) => b.status);
const sent = (w: World) => w.sent().map((x) => `${x.contact}:${x.text}`);

scenario("workflow-chains-two-skills-by-name", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  const { workflowId } = await make(w, "Message two people", [msg("b1", wa, "session.who", "session.text"), msg("b2", wa, "session.who2", "session.text2")]);
  const id = await start(w, workflowId);
  const v = await view(w, id);
  assert.equal(v.status, "done", `the workflow ended done: ${JSON.stringify(v.blocks.map((b) => [b.status, b.note]))}`);
  assert.deepEqual(statuses(v), ["done", "done"], "both blocks done");
  assert.deepEqual(sent(w), ["chinnu:hi", "husn:hello"], "the two skills ran in order, each with the values it was given by name");
  const runIds = v.blocks.map((b) => b.runIds?.[0]);
  assert.ok(runIds[0] && runIds[1] && runIds[0] !== runIds[1], "each block started its own skill run");
  const rs = await w.allRuns();
  const [r1, r2] = runIds.map((rid) => rs.find((r) => r.id === rid)!);
  assert.equal(r1!.status, "done");
  assert.equal(r2!.status, "done");
  assert.ok(r2!.createdAt >= r1!.endedAt!, "the second run was made only after the first one ended");
});

scenario("workflow-output-feeds-next-block", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  // Block 1 makes `session.contact` (its own value of the run); block 2 messages THAT name. `session.contact` is not a
  // start value: only block 1's declared output can supply it.
  const blocks = [
    msg("b1", wa, "session.who", "session.text", { outputs: ["session.contact"] }),
    skill("b2", "Message the same person", wa, { "session.contact": "session.contact", "session.message": "session.text2" }),
  ];
  const sv = ["session.who", "session.text", "session.text2"];
  const { workflowId } = await make(w, "Say it twice", blocks, { startValues: sv });
  const id = await start(w, workflowId, { "session.who": "chinnu", "session.text": "hi", "session.text2": "hello" });
  const v = await view(w, id);
  assert.deepEqual(statuses(v), ["done", "done"], JSON.stringify(v.blocks.map((b) => b.note)));
  assert.deepEqual(sent(w), ["chinnu:hi", "chinnu:hello"], "the fake site got the first block's output, by its name, as the second block's contact");
  // An input that no earlier block (or start value) makes is refused when the workflow is saved.
  await assert.rejects(make(w, "No such name", [msg("b1", wa, "session.who", "session.text"), skill("b2", "x", wa, { "session.contact": "session.contact", "session.message": "session.text2" })], { startValues: sv }),
    /not made by an earlier block/);
});

scenario("workflow-block-fail-stops-or-continues", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  // A block with no value for its input fails ("The value session.who is missing."): nothing is given for session.who.
  const give = { "session.text": "hi", "session.who2": "husn", "session.text2": "hello" };
  // onFail stop: the run fails, the later block is skipped, the site is never touched.
  const stop = await make(w, "Stops", [msg("b1", wa, "session.who", "session.text", { onFail: "stop" }), msg("b2", wa, "session.who2", "session.text2")]);
  let v = await view(w, await start(w, stop.workflowId, give));
  assert.equal(v.status, "failed", "a failed block with onFail stop fails the workflow");
  assert.deepEqual(statuses(v), ["failed", "skipped"], "the later block was skipped");
  assert.match(v.blocks[0]!.note ?? "", /session\.who/, "the note names the missing value");
  assert.deepEqual(sent(w), [], "the second skill never ran");
  // onFail continue: the next block runs and the workflow ends done.
  const go = await make(w, "Continues", [msg("b1", wa, "session.who", "session.text", { onFail: "continue" }), msg("b2", wa, "session.who2", "session.text2")]);
  v = await view(w, await start(w, go.workflowId, give));
  assert.equal(v.status, "done", "a failed block with onFail continue goes on");
  assert.deepEqual(statuses(v), ["failed", "done"]);
  assert.deepEqual(sent(w), ["husn:hello"], "the second skill ran");
  // A condition on the failed outcome: failed -> end; not failed -> next.
  const cond = await make(w, "Branches", [
    msg("b1", wa, "session.who", "session.text", { onFail: "continue" }),
    { kind: "condition", id: "bc1", label: "Did it fail?", block: "b1", is: "failed", then: "end", else: "next", inputs: {}, onFail: "stop" },
    msg("b2", wa, "session.who2", "session.text2"),
  ]);
  w.browser.events.length = 0;
  v = await view(w, await start(w, cond.workflowId, give));
  assert.equal(v.status, "done");
  assert.deepEqual(statuses(v), ["failed", "done", "skipped"], "failed -> the condition ended the workflow; the last block was skipped");
  assert.deepEqual(sent(w), [], "the last skill did not run");
  v = await view(w, await start(w, cond.workflowId, VALUES));
  assert.deepEqual(statuses(v), ["done", "done", "done"], "not failed -> the condition went on and the last block ran");
  assert.deepEqual(sent(w), ["chinnu:hi", "husn:hello"]);
  // A skill run that is stopped (not only a missing value): its block fails as "stopped" and onFail stop ends the workflow.
  w.browser.events.length = 0;
  setRunStarter({ start: async () => false }); // the run stays queued
  const sp = await make(w, "Stopped run", [msg("b1", wa, "session.who", "session.text"), msg("b2", wa, "session.who2", "session.text2")]);
  const id = await start(w, sp.workflowId);
  v = await view(w, id);
  assert.equal(v.status, "running", "the block waits for its queued skill run");
  await w.human.action({ type: "run_stop", runId: v.blocks[0]!.runIds![0]! });
  await w.idle();
  v = await view(w, id);
  assert.equal(v.status, "failed", "the stopped skill run failed its block, and the workflow");
  assert.equal(v.blocks[0]!.outcome, "stopped");
  assert.equal(v.blocks[1]!.status, "skipped");
  assert.deepEqual(sent(w), []);
});

scenario("workflow-signed-version", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  const blocks = [msg("b1", wa, "session.who", "session.text")];
  const sv = ["session.who", "session.text"];
  const { workflowId, version } = await make(w, "Signed", blocks, { startValues: sv });
  assert.equal(version, 1);
  const v2 = await inTx(w, (tx) => workflowStore.update(tx, w.user.id, workflowId, { name: "Signed", definition: { blocks: [{ ...blocks[0], label: "Say hi" }], startValues: sv }, schedule: null } as never));
  assert.equal(v2.version, 2, "a save makes version 2");
  const rows = await w.db.owner.select().from(workflowVersions).where(eq(workflowVersions.workflowId, workflowId)).orderBy(workflowVersions.version);
  assert.deepEqual(rows.map((r) => [r.version, r.status]), [[1, "retired"], [2, "approved"]], "the newer version is the live one");
  assert.ok(rows.every((r) => r.kmsSignature && r.contentHash), "both versions are hashed and signed");
  const ok = await start(w, workflowId, { "session.who": "chinnu", "session.text": "hi" });
  assert.equal((await view(w, ok)).version, 2, "a run uses the live signed version");
  assert.deepEqual(sent(w), ["chinnu:hi"]);
  // Tamper 1: the stored definition changes after signing (owner db update): the start is refused, nothing is made.
  const count = async () => (await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId))).length;
  const before = await count();
  const live = rows[1]!;
  const go = () => inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.who": "husn", "session.text": "yo" } }));
  await w.db.owner.execute(sql`update workflow_versions set definition = jsonb_set(definition, '{blocks,0,label}', '"Pay the fee"') where id = ${live.id}`);
  await assert.rejects(go(), /did not pass its check/);
  assert.equal(await count(), before, "no run was made");
  // Tamper 2: the definition is put back but the signature is another version's: refused too (the signature is checked).
  await w.db.owner.update(workflowVersions).set({ definition: live.definition, kmsSignature: rows[0]!.kmsSignature }).where(eq(workflowVersions.id, live.id));
  await assert.rejects(go(), /did not pass its check/);
  assert.equal(await count(), before);
  assert.deepEqual(sent(w), ["chinnu:hi"], "nothing was sent by a refused start");
  // Put right: it runs again.
  await w.db.owner.update(workflowVersions).set({ kmsSignature: live.kmsSignature }).where(eq(workflowVersions.id, live.id));
  const again = await start(w, workflowId, { "session.who": "husn", "session.text": "yo" });
  assert.equal((await view(w, again)).status, "done");
  assert.deepEqual(sent(w), ["chinnu:hi", "husn:yo"]);
  // Tamper 3 (L6): a stored field is taken away that the parser puts back by default (`onFail`). The parsed copy would hash
  // like the signed one, so the stored JSON AS WRITTEN is hashed: refused.
  await w.db.owner.execute(sql`update workflow_versions set definition = definition #- '{blocks,0,onFail}' where id = ${live.id}`);
  const n3 = await count();
  await assert.rejects(go(), /did not pass its check/);
  assert.equal(await count(), n3, "no run was made for a definition that lost a defaulted field");
  await w.db.owner.update(workflowVersions).set({ definition: live.definition }).where(eq(workflowVersions.id, live.id));
  assert.equal((await view(w, await start(w, workflowId, { "session.who": "husn", "session.text": "yo" }))).status, "done", "put right: it runs");
});

scenario("schedule-runs-workflow", {
  world: { ...NO_ROTATE, values: { "session.who": { value: "chinnu", label: "Who" }, "session.text": { value: "hi", label: "Text" } } }, invariants: SKIP,
}, async (w) => {
  const wa = await savedWa(w);
  const sv = ["session.who", "session.text"];
  const { workflowId } = await make(w, "Every morning", [msg("b1", wa, "session.who", "session.text")], { schedule: "30 9 * * *", startValues: sv });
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
  assert.deepEqual(sent(w), ["chinnu:hi"], "the scheduled run used the owner's saved values, read by name");
  const [after] = await w.db.owner.select().from(workflows).where(eq(workflows.id, workflowId));
  assert.equal(after!.nextDueAt!.getTime() - due.getTime(), 86_400_000, "next_due_at moved to the same India time tomorrow");
  // The same minute again: no second run.
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => at), /started 0/);
  assert.equal((await runsOf()).length, 1);
  // A line that is not valid is refused when it is saved.
  await assert.rejects(make(w, "Bad line", [msg("b1", wa, "session.who", "session.text")], { schedule: "61 9 * * *", startValues: sv }), /minute must be from 0 to 59/);
});

// ── more rows of the same lane ─────────────────────────────────────────────────────────────────────────────────

scenario("workflow-chat-order-starts-it", {
  world: {
    ...NO_ROTATE, values: { "session.who": { value: "chinnu", label: "Who" }, "session.text": { value: "hi", label: "Text" } },
    // The scripted brain reads "run my … workflow" as an order (a real model does); routing then meets the workflow.
    brainWords: (msg, _state, req) => (/workflow$/i.test(msg) ? intentReply(req, { intent: "new_order", order: msg }, { steps: ["Run the workflow"] }) : null),
  }, invariants: SKIP,
}, async (w) => {
  const wa = await savedWa(w);
  const sv = ["session.who", "session.text"];
  const { workflowId } = await make(w, "Monthly message round", [msg("b1", wa, "session.who", "session.text")], { startValues: sv });
  await w.human.newChat();
  await w.human.say("run my monthly message round workflow");
  await w.idle();
  const rs = await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId));
  assert.equal(rs.length, 1, "the order started the workflow");
  assert.equal(rs[0]!.trigger, "chat");
  assert.equal(rs[0]!.status, "done");
  assert.deepEqual(sent(w), ["chinnu:hi"]);
  assert.ok((await w.human.cards()).some((c) => /Started your workflow “Monthly message round”/.test(JSON.stringify(c.data))), "a text card says so");
  // An ordinary order is still the skill's, not the workflow's.
  await w.human.newChat();
  await w.human.say(WA);
  assert.equal((await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId))).length, 1, "no second workflow run");
});

scenario("workflow-wait-block-waits-then-goes-on", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  const { workflowId } = await make(w, "Wait", [{ kind: "wait", id: "bw1", label: "Wait half an hour", minutes: 30, inputs: {}, onFail: "stop" }, msg("b2", wa, "session.who", "session.text")]);
  const id = await start(w, workflowId);
  let v = await view(w, id);
  assert.deepEqual(statuses(v), ["running", "pending"], "the wait block holds the workflow");
  assert.deepEqual(sent(w), []);
  const until = new Date(v.blocks[0]!.until!);
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date(until.getTime() - 60_000)), /woke 0/, "not yet");
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date(until.getTime() + 60_000)), /woke 1/, "the tick wakes it");
  await w.idle();
  v = await view(w, id);
  assert.deepEqual(statuses(v), ["done", "done"]);
  assert.deepEqual(sent(w), ["chinnu:hi"]);
});

scenario("workflow-other-owner-cannot-see-or-start-it", { world: NO_ROTATE, invariants: SKIP }, async (w) => {
  const wa = await savedWa(w);
  const blocks = [msg("b1", wa, "session.who", "session.text")];
  const sv = ["session.who", "session.text"];
  const { workflowId } = await make(w, "Mine", blocks, { startValues: sv });
  const other = "00000000-0000-4000-8000-000000000001";
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${other}, 'other@bench.test', 'Other', true) on conflict do nothing`);
  await withUser(appDb(), other, async (tx) => {
    assert.equal(await workflowStore.get(tx, workflowId), null, "RLS: not found");
    assert.deepEqual(await workflowStore.list(tx), []);
    await assert.rejects(workflowStore.start(tx, other, workflowId, { trigger: "manual", values: {} }), /not found/i);
    await assert.rejects(workflowStore.update(tx, other, workflowId, { name: "x", definition: { blocks, startValues: sv }, schedule: null } as never), /not found/i);
    // A workflow may not name another owner's skill either.
    await assert.rejects(workflowStore.create(tx, other, { name: "steal", definition: { blocks, startValues: sv }, schedule: null } as never), /not yours/);
  });
});
