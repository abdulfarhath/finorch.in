/**
 * #5 / #14 review fixes (wf-fix1), engine-driven: a real workflow run (workflowStore.start) with an email block, the REAL
 * Yes / No buttons (chat/actions.ts `wf_ask_answer`), the real jobs tick. Only the mail sender is a fake (no real mail).
 * Nothing here registers a hook: the owner's answer must resume the run by itself (H1).
 *   workflow-owner-yes-resumes-and-sends   H1 (+ L7)   the owner's Yes resumes the run and the mail goes out
 *   workflow-send-once-after-commit        M2          the send is made after the commit, once, never again
 *   workflow-sweep-resumes-missed-end      M3          a missed skill-run end is picked up by the minute tick
 *   workflow-session-delete-with-run       M1          a session with a workflow run can be deleted once the run ended
 *   workflow-no-answer-scope               L2          a No with free mode off is this run only; with it on it is kept per workflow until the owner changes the recipient
 *   workflow-chat-start-error-plain        L1          a start error never shows arbitrary error text in the chat
 * wf-fix2 (review round 2):
 *   workflow-new-target-one-card-for-many-runs   MED-1   runs wait on one new recipient: ONE card, one Yes, every run sends
 *   workflow-archive-stops-open-runs             LOW-6   removing a workflow stops its open runs; nothing is sent after
 *   workflow-stop-while-sending-keeps-note       LOW-2   a stop while the mail is going out says "may have been sent", then the real result
 *   workflow-send-answer-write-retried           LOW-3   a failed write of the send's answer is tried again; the real result is kept
 *   workflow-sweep-pages-past-200                LOW-5   the minute tick reaches a run that sits behind 200 older open runs
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, deleteSessionCascade, eq, SessionError, sql, uuidv7, withUser, workflowAsks, workflowRuns, workflowTargets, workSessions, type Tx } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { workflowsJob } from "@/lib/jobs/workflows";
import { setRunStarter, realExecutors } from "@/lib/workflows/executors";
import { makeEmailExecutor } from "@/lib/workflows/email";
import { advance, performSend, recoverSends, resumeFromRun, retryBlock, sendSeams, setEngineDeps } from "@/lib/workflows/engine";
import { tryWorkflowOrder } from "@/lib/workflows/chat";
import { answerOwnerAskLocked } from "@/lib/workflows/owner-ask";
import { workflowStore } from "@/lib/workflows/store";
import type { MailSender, OutgoingMail } from "@/lib/workflows/types";
import { savedSubagent, waOrder } from "../harness/flows";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const CLIENT = "chinnu.kumar@example.com";
const NAME = "Chinnu Kumar";
const PERIOD = "November 2026";
const START = ["session.client_email", "session.client_name", "session.period"];
const VALUES = { "session.client_email": CLIENT, "session.client_name": NAME, "session.period": PERIOD };

const inTx = <T>(w: World, fn: (tx: Tx) => Promise<T>) => w.as(() => withUser(appDb(), w.user.id, fn));
// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};

const emailBlock = (o: Record<string, unknown> = {}) => ({
  kind: "email", id: "be1", label: "Email the client", onFail: "stop", inputs: {}, to: ["session.client_email"],
  subject: "GSTR-2B for {session.period}", body: "Hello {session.client_name}, the file for {session.period} is attached.", attachments: [], ...o,
});
const make = (w: World, name = "Monthly mail", block: Record<string, unknown> = emailBlock()) =>
  inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name, definition: { blocks: [block], startValues: START }, schedule: null } as never));

/** The engine uses a FAKE mail sender; it records what the world looked like at the moment of the call. */
function useFakeMail() {
  const sent: OutgoingMail[] = [];
  const at: { startReturned: boolean; send: string | undefined; status: string | undefined }[] = [];
  const flag = { startReturned: false };
  const sender: MailSender = {
    async name() { return "Gmail"; },
    async send(t, _u, m) {
      const [r] = await t.select().from(workflowRuns).orderBy(sql`created_at desc`).limit(1);
      at.push({ startReturned: flag.startReturned, send: r?.blocks[0]?.send, status: r?.status });
      sent.push(m);
      return { ok: true };
    },
  };
  setEngineDeps({ executors: { ...realExecutors, email: makeEmailExecutor({ sender }) }, now: () => new Date(), stopRuns: async () => undefined });
  return { sent, at, flag };
}
const start = async (w: World, workflowId: string, flag?: { startReturned: boolean }) => {
  if (flag) flag.startReturned = false;
  const r = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", chatId: w.human.chatId, values: VALUES }));
  if (flag) flag.startReturned = true;
  await w.idle();
  return r.workflowRunId;
};
const runRow = async (w: World, id: string) => (await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.id, id)))[0]!;
const askCards = async (w: World) => (await w.human.cards()).filter((c) => JSON.stringify(c.data).includes("wf_ask_answer"));
const allow = async (w: World, workflowId: string, address = CLIENT) => {
  const { normalizeAddress, targetHash } = await import("@/lib/workflows/targets");
  const { uuidv7 } = await import("@orchesh/db");
  await w.db.owner.insert(workflowTargets).values({ id: uuidv7(), userId: w.user.id, workflowId, kind: "email", targetHash: targetHash(w.user.id, "email", normalizeAddress(address)), verdict: "allow" });
};

scenario("workflow-owner-yes-resumes-and-sends", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    const id = await start(w, workflowId);
    // A new recipient: the block asks, nothing is sent, the run waits for the owner.
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal(mail.sent.length, 0);
    assert.equal((await askCards(w)).length, 1);
    // L7: an answer that names another block does nothing.
    const touched = async () => (await runRow(w, id)).updatedAt.getTime();
    const before = await touched();
    assert.equal(await inTx(w, (tx) => retryBlock(tx, id, "bother")), "waiting_owner");
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal(await touched(), before, "the run row was not touched: the block was not run again for another block's answer");
    // The REAL Yes button. No hook is registered by this file: the chat action itself resumes the run.
    await w.human.click("Yes");
    await w.idle();
    const row = await runRow(w, id);
    assert.equal(row.status, "done", `the run went on after the Yes: ${JSON.stringify(row.blocks)}`);
    assert.equal(mail.sent.length, 1, "the mail was sent");
    assert.deepEqual(mail.sent[0]!.to, [CLIENT]);
    assert.equal(mail.sent[0]!.subject, `GSTR-2B for ${PERIOD}`);
    assert.equal(row.blocks[0]!.status, "done");
    // A second press finds nothing and sends nothing more.
    await w.human.click("Yes").catch(() => undefined);
    await w.idle();
    assert.equal(mail.sent.length, 1);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-send-once-after-commit", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    await allow(w, workflowId); // a known recipient: no question, the send is the first thing that happens
    const id = await start(w, workflowId, mail.flag);
    assert.equal(mail.sent.length, 1, "sent");
    assert.deepEqual(mail.at, [{ startReturned: true, send: "sending", status: "running" }],
      "the sender was called AFTER the start's transaction committed, with the claim (sending) already committed");
    let row = await runRow(w, id);
    assert.equal(row.status, "done");
    assert.equal(row.blocks[0]!.send, "sent");
    // A second advance / resume / retry / recover / performSend never sends again.
    await inTx(w, (tx) => advance(tx, id));
    await inTx(w, (tx) => resumeFromRun(tx, id));
    await inTx(w, (tx) => retryBlock(tx, id));
    await inTx(w, (tx) => recoverSends(tx, id, new Date(Date.now() + 3_600_000)));
    assert.equal(await performSend(w.user.id, id, "be1", async () => { mail.sent.push({} as OutgoingMail); return { ok: true }; }), false, "the claim is taken: no second send");
    await w.idle();
    assert.equal(mail.sent.length, 1, "still one mail");

    // A crash after the claim ("sending", old): the tick fails the block with a note and does NOT send again.
    const two = await start(w, workflowId, mail.flag);
    assert.equal(mail.sent.length, 2);
    await w.db.owner.update(workflowRuns).set({ status: "running", cursor: 0, endedAt: null, blocks: [{ id: "be1", status: "running", send: "sending", sendAt: new Date(Date.now() - 3_600_000).toISOString() }] }).where(eq(workflowRuns.id, two));
    assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date()), /swept 1/);
    await w.idle();
    row = await runRow(w, two);
    assert.equal(row.status, "failed");
    assert.match(row.blocks[0]!.note ?? "", /may have been sent/);
    assert.equal(mail.sent.length, 2, "never resent after a crash");

    // A crash before the call ("intent", old): nothing was sent, so the tick runs the block again, once.
    const three = await start(w, workflowId, mail.flag);
    assert.equal(mail.sent.length, 3);
    await w.db.owner.update(workflowRuns).set({ status: "running", cursor: 0, endedAt: null, blocks: [{ id: "be1", status: "running", send: "intent", sendAt: new Date(Date.now() - 3_600_000).toISOString() }] }).where(eq(workflowRuns.id, three));
    assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date()), /swept 1/);
    await w.idle();
    assert.equal((await runRow(w, three)).status, "done");
    assert.equal(mail.sent.length, 4, "sent once more, by the recovered block");
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-sweep-resumes-missed-end", { world: { wa: { rotate: false, newOnTop: false } }, invariants: { skip: ["I6" as const] } }, async (w) => {
  await waOrder(w, "message chinnu saying hi on whatsapp", { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await setFree(w, true);
  setRunStarter({ start: async () => false }); // the skill run stays queued; its end will be "missed" (no listener here)
  const block = { kind: "skill", id: "b1", label: "Say hi", subagentId: wa, inputs: { "session.contact": "session.who", "session.message": "session.text" }, outputs: [], onFail: "stop" };
  const { workflowId } = await inTx(w, (tx) => workflowStore.create(tx, w.user.id, { name: "Hi", definition: { blocks: [block], startValues: ["session.who", "session.text"] }, schedule: null } as never));
  const { workflowRunId } = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", values: { "session.who": "chinnu", "session.text": "hi" } }));
  await w.idle();
  let row = await runRow(w, workflowRunId);
  assert.equal(row.status, "running");
  const runId = row.blocks[0]!.runIds![0]!;
  // Not ended yet: the tick leaves it alone.
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date()), /swept 0/);
  // The skill run ends WITHOUT telling the listener (the miss).
  await w.db.owner.execute(sql`update runs set status = 'stopped', ended_at = now() where id = ${runId}`);
  assert.equal((await runRow(w, workflowRunId)).status, "running", "nobody told the workflow");
  assert.match(await workflowsJob(w.db.jobs, 60_000, () => new Date()), /swept 1/);
  await w.idle();
  row = await runRow(w, workflowRunId);
  assert.equal(row.status, "failed", "the tick saw the ended run and ended the block (stopped = failed)");
  assert.equal(row.blocks[0]!.outcome, "stopped");
});

scenario("workflow-session-delete-with-run", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    useFakeMail();
    const { workflowId } = await make(w);
    const id = await start(w, workflowId);
    const row = await runRow(w, id);
    assert.equal(row.status, "waiting_owner");
    const del = () => inTx(w, (tx) => deleteSessionCascade(tx, { id: w.user.id }, row.sessionId));
    await assert.rejects(del(), (e: unknown) => e instanceof SessionError && e.code === "live_run", "a workflow that is still going holds its session");
    await inTx(w, (tx) => workflowStore.stop(tx, w.user.id, id));
    await del();
    assert.equal((await w.db.owner.select().from(workflowRuns).where(eq(workflowRuns.id, id))).length, 0, "the ended run went with its session");
    assert.equal((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, id))).length, 0, "and its question");
    assert.equal((await w.db.owner.select().from(workSessions).where(eq(workSessions.id, row.sessionId))).length, 0);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-no-answer-scope", { invariants: false }, async (w) => {
  try {
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    const targets = async () => (await w.db.owner.select().from(workflowTargets).where(and(eq(workflowTargets.workflowId, workflowId)))).length;
    // Free mode OFF: every send asks; a No is this run + block only.
    await setFree(w, false);
    const a = await start(w, workflowId);
    assert.equal((await runRow(w, a)).status, "waiting_owner");
    await w.human.click("No");
    await w.idle();
    assert.equal((await runRow(w, a)).status, "failed");
    assert.equal(await targets(), 0, "a No with free mode off is not kept per workflow");
    const b = await start(w, workflowId);
    assert.equal((await runRow(w, b)).status, "waiting_owner", "the next run asks again");
    await w.human.click("Yes");
    await w.idle();
    assert.equal(await targets(), 0, "a Yes with free mode off is not kept either");
    assert.equal(mail.sent.length, 1);
    // Free mode ON: a No is kept per workflow.
    await setFree(w, true);
    const c = await start(w, workflowId);
    assert.equal((await runRow(w, c)).status, "waiting_owner");
    await w.human.click("No");
    await w.idle();
    assert.equal(await targets(), 1);
    const cards = (await askCards(w)).length;
    const d = await start(w, workflowId);
    assert.equal((await runRow(w, d)).status, "failed", "a kept No fails without asking");
    assert.equal((await askCards(w)).length, cards);
    // A new version with other recipients clears the kept No: the owner is asked again.
    await inTx(w, (tx) => workflowStore.update(tx, w.user.id, workflowId, { name: "Monthly mail", definition: { blocks: [emailBlock({ to: ["session.client_email", "session.client_name"] })], startValues: START }, schedule: null } as never));
    // (the new recipient list is not valid mail, so only the clearing is checked)
    assert.equal(await targets(), 0, "changed recipients forget the old No");
    // A new version that does not change the recipients keeps what the owner answered.
    await w.db.owner.insert(workflowTargets).values({ id: "0190a000-0000-7000-8000-0000000000aa", userId: w.user.id, workflowId, kind: "email", targetHash: "h".repeat(64), verdict: "deny" });
    await inTx(w, (tx) => workflowStore.update(tx, w.user.id, workflowId, { name: "Monthly mail", definition: { blocks: [emailBlock({ to: ["session.client_email", "session.client_name"], label: "Mail it" })], startValues: START }, schedule: null } as never));
    assert.equal(await targets(), 1, "a label change is not a new recipient");
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-chat-start-error-plain", { invariants: false }, async (w) => {
  await w.human.newChat();
  const { workflowId } = await make(w, "Monthly mail report");
  const posted: string[] = [];
  const real = workflowStore.start;
  const secret = "pw=hunter2 at 10.0.0.9";
  try {
    // A start that fails with an arbitrary error: nothing of it reaches the chat.
    workflowStore.start = async () => { throw new Error(secret); };
    const handled = await inTx(w, (tx) => tryWorkflowOrder(tx, { id: w.user.id }, w.human.chatId!, "run my monthly mail report workflow", async (_t, text) => { posted.push(text); }));
    assert.equal(handled, true);
    assert.equal(posted.length, 1);
    assert.match(posted[0]!, /Could not start your workflow/);
    assert.ok(!posted[0]!.includes("hunter2") && !posted[0]!.includes("10.0.0.9"), "no error text in the chat");
    // Our own plain sentence is still shown.
    const { WorkflowError } = await import("@/lib/workflows/engine");
    workflowStore.start = async () => { throw new WorkflowError("integrity", "This workflow's saved version did not pass its check, so it was not run."); };
    posted.length = 0;
    await inTx(w, (tx) => tryWorkflowOrder(tx, { id: w.user.id }, w.human.chatId!, "run my monthly mail report workflow", async (_t, text) => { posted.push(text); }));
    assert.match(posted[0]!, /did not pass its check/);
  } finally {
    workflowStore.start = real;
  }
  void workflowId;
});

// ── wf-fix2 ───────────────────────────────────────────────────────────────────────────────────────────────────

scenario("workflow-new-target-one-card-for-many-runs", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    // A daily schedule and an owner who does not answer: three runs reach the same new recipient.
    const a = await start(w, workflowId);
    const b = await start(w, workflowId);
    const c = await start(w, workflowId);
    for (const id of [a, b, c]) assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal(mail.sent.length, 0);
    assert.equal((await askCards(w)).length, 1, "ONE card for the one new address, not one per run");
    const asks = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowId, workflowId));
    assert.equal(asks.length, 3, "each run keeps its own waiting row");
    assert.equal(asks.filter((x) => x.viaAskId === null).length, 1, "only one of them holds the card");
    assert.ok(asks.every((x) => x.status === "pending"));
    // One Yes sends every waiting run, each once.
    await w.human.click("Yes");
    await w.idle();
    for (const id of [a, b, c]) assert.equal((await runRow(w, id)).status, "done", `run ${id} went on after the one Yes`);
    assert.equal(mail.sent.length, 3, "each run sent its own mail, once");
    assert.ok((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowId, workflowId))).every((x) => x.status === "yes"));
    // The address is known now: a later run sends without a card.
    const d = await start(w, workflowId);
    assert.equal((await runRow(w, d)).status, "done");
    assert.equal((await askCards(w)).length, 1, "still the one card");
    // The old card pressed again does nothing more.
    await w.human.click("Yes").catch(() => undefined);
    await w.idle();
    assert.equal(mail.sent.length, 4);

    // A No fails every waiting run (and is kept per workflow, free mode on).
    const { workflowId: other } = await make(w, "Other mail");
    const e = await start(w, other);
    const f = await start(w, other);
    assert.equal((await askCards(w)).length, 2, "one more card, for the other workflow only");
    await w.human.click("No");
    await w.idle();
    for (const id of [e, f]) assert.equal((await runRow(w, id)).status, "failed");
    assert.equal(mail.sent.length, 4);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-archive-stops-open-runs", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    const id = await start(w, workflowId);
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    await inTx(w, (tx) => workflowStore.archive(tx, w.user.id, workflowId));
    const row = await runRow(w, id);
    assert.equal(row.status, "stopped", "the open run was stopped with its workflow");
    assert.equal(row.blocks[0]!.outcome, "stopped");
    // The card is still in the chat: a Yes on it must send nothing.
    await w.human.click("Yes").catch(() => undefined);
    await w.idle();
    assert.equal(mail.sent.length, 0, "nothing sent for a removed workflow");
    assert.equal((await runRow(w, id)).status, "stopped");

    // Second line of defence: a run that is somehow still open is refused by the engine itself.
    const { workflowId: second } = await make(w, "Second");
    await allow(w, second);
    const open = await start(w, second);
    assert.equal(mail.sent.length, 1, "a live workflow sends");
    await w.db.owner.update(workflowRuns).set({ status: "running", cursor: 0, endedAt: null, blocks: [{ id: "be1", status: "pending" }] }).where(eq(workflowRuns.id, open));
    await w.db.owner.execute(sql`update workflows set archived = true where id = ${second}`);
    await inTx(w, (tx) => advance(tx, open));
    await w.idle();
    assert.equal((await runRow(w, open)).status, "stopped", "an archived workflow starts no block");
    assert.equal(mail.sent.length, 1, "no second mail");
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-stop-while-sending-keeps-note", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const seen: { sendBefore?: string; noteMid?: string; statusMid?: string } = {};
    let runId = "";
    // The owner presses Stop while the mail call is out (inside the sender).
    const sender: MailSender = {
      async name() { return "Gmail"; },
      async send(t) {
        const [r] = await t.select().from(workflowRuns).orderBy(sql`created_at desc`).limit(1);
        runId = r!.id;
        seen.sendBefore = r!.blocks[0]!.send;
        await workflowStore.stop(t, w.user.id, runId); // (in the same transaction: the bench world has one connection)
        const [mid] = await t.select().from(workflowRuns).where(eq(workflowRuns.id, runId));
        seen.noteMid = mid!.blocks[0]!.note;
        seen.statusMid = mid!.status;
        return { ok: true };
      },
    };
    setEngineDeps({ executors: { ...realExecutors, email: makeEmailExecutor({ sender }) }, now: () => new Date(), stopRuns: async () => undefined });
    const { workflowId } = await make(w);
    await allow(w, workflowId);
    await start(w, workflowId);
    await w.idle();
    assert.equal(seen.sendBefore, "sending");
    assert.equal(seen.statusMid, "stopped");
    assert.match(seen.noteMid ?? "", /may have been sent/, "a stop in the middle of a send never reads as a plain stop");
    // The call came back OK: the stopped run records what really happened.
    const row = await runRow(w, runId);
    assert.equal(row.status, "stopped");
    assert.equal(row.blocks[0]!.send, "sent");
    assert.match(row.blocks[0]!.note ?? "", /had already gone out/);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-send-answer-write-retried", { invariants: false }, async (w) => {
  const realComplete = sendSeams.complete;
  const realWaits = sendSeams.retryMs;
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    await allow(w, workflowId);
    let tries = 0;
    sendSeams.retryMs = [1, 1, 1];
    sendSeams.complete = async (tx, runId, blockId, r) => {
      tries++;
      if (tries <= 2) throw new Error("connection lost");
      return realComplete(tx, runId, blockId, r);
    };
    const id = await start(w, workflowId);
    await w.idle();
    assert.equal(mail.sent.length, 1);
    assert.equal(tries, 3, "two failed writes, then the answer was written");
    const row = await runRow(w, id);
    assert.equal(row.status, "done", "the known OK result was kept, not turned into 'may have been sent'");
    assert.equal(row.blocks[0]!.send, "sent");
  } finally {
    sendSeams.complete = realComplete;
    sendSeams.retryMs = realWaits;
    setEngineDeps(null);
  }
});

scenario("workflow-sweep-pages-past-200", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    useFakeMail();
    const { workflowId } = await make(w);
    const id = await start(w, workflowId); // a real run (waiting for the owner)
    const base = await runRow(w, id);
    // 200 older open runs (a skill run that has not ended) sit in front of it.
    const decoys = Array.from({ length: 200 }, (_, i) => ({
      ...base, id: uuidv7(), status: "running" as const, cursor: 0, updatedAt: new Date(Date.UTC(2020, 0, 1, 0, 0, i)),
      blocks: [{ id: "be1", status: "running" as const, runIds: ["00000000-0000-7000-8000-00000000dead"] }],
    }));
    await w.db.owner.insert(workflowRuns).values(decoys);
    // The real one is a send that was left "sending" long ago: the tick must fail it with a note.
    await w.db.owner.update(workflowRuns).set({
      status: "running", endedAt: null, updatedAt: new Date(Date.UTC(2026, 0, 1)),
      blocks: [{ id: "be1", status: "running", send: "sending", sendAt: new Date(Date.now() - 3_600_000).toISOString() }],
    }).where(eq(workflowRuns.id, id));
    const out = await workflowsJob(w.db.jobs, 60_000, () => new Date());
    await w.idle();
    assert.match(out, /swept 1\b/, out);
    const row = await runRow(w, id);
    assert.equal(row.status, "failed", "the run behind 200 older ones was reached");
    assert.match(row.blocks[0]!.note ?? "", /may have been sent/);
  } finally {
    setEngineDeps(null);
  }
});

// ── wf-fix3 ───────────────────────────────────────────────────────────────────────────────────────────────────

scenario("workflow-free-mode-flip-between-ask-and-answer", { invariants: false }, async (w) => {
  const SECOND = "second.person@example.com";
  const two = emailBlock({ to: ["session.client_email", "session.second_email"] });
  const startTwo = async (workflowId: string) => {
    const r = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", chatId: w.human.chatId, values: { ...VALUES, "session.second_email": SECOND } }));
    await w.idle();
    return r.workflowRunId;
  };
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    // Case 1: [A, B]; A is allowed, B is new: the ask holds {B}. The owner switches free mode off, then presses Yes.
    const { workflowId } = await inTx(w, (tx) =>
      workflowStore.create(tx, w.user.id, { name: "Two", definition: { blocks: [two], startValues: [...START, "session.second_email"] }, schedule: null } as never));
    await allow(w, workflowId);
    const id = await startTwo(workflowId);
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal((await askCards(w)).length, 1);
    await setFree(w, false);
    await w.human.click("Yes");
    await w.idle();
    // Free mode is off: A was never asked under D-cc2, so ONE more card comes, for BOTH addresses. It does not loop.
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal(mail.sent.length, 0);
    assert.equal((await askCards(w)).length, 2, "one new card (not an endless row of them)");
    const [ask] = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, id));
    assert.equal(ask!.status, "pending");
    assert.equal(ask!.targetHashes.length, 2, "the new question covers every address of the block");
    await w.human.click("Yes");
    await w.idle();
    assert.equal((await runRow(w, id)).status, "done", JSON.stringify((await runRow(w, id)).blocks));
    assert.equal(mail.sent.length, 1, "sent exactly once");
    assert.deepEqual(mail.sent[0]!.to, [CLIENT, SECOND]);
    assert.equal((await askCards(w)).length, 2, "no more cards");

    // Case 2: two runs linked to one card (free on); free mode goes off; ONE Yes answers only the run of that card.
    await setFree(w, true);
    const { workflowId: one } = await make(w, "One");
    const a = await start(w, one);
    const b = await start(w, one);
    const cards = (await askCards(w)).length;
    assert.equal((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowId, one))).filter((x) => x.viaAskId).length, 1, "b is linked to a's card");
    await setFree(w, false);
    await w.human.click("Yes");
    await w.idle();
    assert.equal((await runRow(w, a)).status, "done", "the answered run sent");
    assert.equal(mail.sent.length, 2, "only one more mail: b did not send on a's answer");
    assert.equal((await runRow(w, b)).status, "waiting_owner", "b waits for its own answer");
    assert.equal((await askCards(w)).length, cards + 1, "b got a card of its own");
    const bAsk = (await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, b)))[0]!;
    assert.equal(bAsk.status, "pending");
    assert.equal(bAsk.viaAskId, null, "its link is cut");
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-stopped-run-card-not-reused", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    const a = await start(w, workflowId);
    assert.equal((await askCards(w)).length, 1);
    await inTx(w, (tx) => workflowStore.stop(tx, w.user.id, a));
    const [closed] = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, a));
    assert.equal(closed!.status, "no", "the stopped run's question is closed");
    // A new run does not wait on the dead card: it posts its own.
    const b = await start(w, workflowId);
    assert.equal((await askCards(w)).length, 2, "b has a card of its own");
    const bAsk = (await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, b)))[0]!;
    assert.equal(bAsk.viaAskId, null);
    assert.equal(bAsk.status, "pending");
    // c waits on b's live card; when b is stopped, c is asked again with a card of its own.
    const c = await start(w, workflowId);
    assert.equal((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, c)))[0]!.viaAskId, bAsk.id, "c links to the live card of b");
    await inTx(w, (tx) => workflowStore.stop(tx, w.user.id, b));
    assert.equal((await runRow(w, c)).status, "waiting_owner");
    assert.equal((await askCards(w)).length, 3, "c got its own card when b's was closed");
    assert.equal(mail.sent.length, 0);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-skill-start-not-called-on-rollback", { world: { wa: { rotate: false, newOnTop: false } }, invariants: { skip: ["I6" as const] } }, async (w) => {
  const { skillExecutor } = await import("@/lib/workflows/executors");
  await waOrder(w, "message chinnu saying hi on whatsapp", { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await setFree(w, true);
  const started: string[] = [];
  setRunStarter({ start: async (_u, s) => { started.push(s.run_id); return true; } });
  try {
    const ctx = async (tx: Tx) => {
      const { createWorkSession } = await import("@orchesh/db");
      const s = await createWorkSession(tx, { userId: w.user.id, title: "wf test", kind: "workflow" });
      return { userId: w.user.id, sessionId: typeof s === "string" ? s : (s as { id: string }).id, workflowId: uuidv7(), workflowRunId: uuidv7(), chatId: null, free: true } as never;
    };
    const block = { kind: "skill", id: "s1", label: "Say hi", subagentId: wa, inputs: {}, outputs: [], onFail: "stop" } as never;
    const scope = { get: async () => null, file: async () => null, put: async () => undefined } as never;
    // A creation that is rolled back never starts anything.
    let made = "";
    await assert.rejects(w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const r = await skillExecutor.run(tx, await ctx(tx), block, scope);
      made = r.kind;
      throw new Error("boom");
    })), /boom/);
    assert.equal(made, "started", "the run was made inside the transaction that then rolled back");
    // main-green: the bench clock (harness/clock.ts) turns every short timer into 1 ms, so a fixed "700 ms" sleep was a 1 ms
    // sleep, shorter than the 300 ms (1 ms) start timer plus its database read whenever PGlite was busy (the full run): wait
    // for every scheduled job and query to finish instead. A start that was ever going to happen has happened by then.
    await w.idle();
    assert.deepEqual(started, [], "a rolled-back creation never calls the starter");
    // A committed one does.
    const ok = await w.as(() => withUser(appDb(), w.user.id, async (tx) => skillExecutor.run(tx, await ctx(tx), block, scope)));
    assert.equal(ok.kind, "started");
    await w.idle();
    assert.deepEqual(started, (ok as { runIds: string[] }).runIds, "a committed creation starts its run");
  } finally {
    setRunStarter(null);
  }
});

scenario("workflow-answer-one-run-throws-others-resume", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    let sentCount = 0;
    let n = 0;
    let explode = false;
    let armed = false;
    const sender: MailSender = { async name() { return "Gmail"; }, async send() { sentCount++; return { ok: true }; } };
    const inner = makeEmailExecutor({ sender });
    const email = { ...inner, run: async (...args: Parameters<typeof inner.run>) => {
      const r = await inner.run(...args);
      if (++n === 2 && armed) explode = true; // the second resumed run throws after its block ran (an unexpected bug)
      return r;
    } };
    setEngineDeps({ executors: { ...realExecutors, email }, now: () => { if (explode) { explode = false; throw new TypeError("unexpected"); } return new Date(); }, stopRuns: async () => undefined });
    const { workflowId } = await make(w);
    const ids = [await start(w, workflowId), await start(w, workflowId), await start(w, workflowId)];
    n = 0; armed = true;
    await w.human.click("Yes");
    await w.idle();
    const statuses = await Promise.all(ids.map(async (i) => (await runRow(w, i)).status));
    assert.equal(statuses.filter((s) => s === "done").length, 2, `the two other runs went on: ${statuses.join(",")}`);
    assert.equal(statuses.filter((s) => s === "waiting_owner").length, 1, "the run that threw was rolled back to its waiting state");
    assert.equal(sentCount, 2);
    const asks = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowId, workflowId));
    assert.ok(asks.every((x) => x.status === "yes"), "the answer itself was kept");
    // D-wf10 (4): the minute tick re-drives the run that threw (waiting_owner + its ask answered): it ends, and sends.
    const thrower = ids[statuses.indexOf("waiting_owner")]!;
    await workflowsJob(w.db.jobs, 60_000, () => new Date());
    await w.idle();
    assert.equal((await runRow(w, thrower)).status, "done", "the sweep finished the run that threw");
    assert.equal(sentCount, 3, "its mail went out, once");
  } finally {
    setEngineDeps(null);
  }
});

// ── wf-fix4 (D-wf10) ──────────────────────────────────────────────────────────────────────────────────────────

scenario("workflow-stranded-link-is-swept", { invariants: false }, async (w) => {
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const { workflowId } = await make(w);
    const a = await start(w, workflowId);
    const b = await start(w, workflowId);
    const asks = (id: string) => w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, id)).then((r) => r[0]!);
    const aAsk = await asks(a);
    assert.equal((await asks(b)).viaAskId, aAsk.id, "b waits on a's card");
    assert.equal((await askCards(w)).length, 1);
    // Stranded by hand: a's card was answered Yes (its resume threw, nothing re-drove it); b is still linked to it.
    await w.db.owner.update(workflowAsks).set({ status: "yes", answeredAt: new Date() }).where(eq(workflowAsks.id, aAsk.id));
    const out = await workflowsJob(w.db.jobs, 60_000, () => new Date());
    await w.idle();
    assert.match(out, /redriven 2\b/, out);
    assert.equal((await runRow(w, a)).status, "done", "a (its own ask answered) sent");
    assert.equal(mail.sent.length, 1);
    assert.equal((await runRow(w, b)).status, "waiting_owner", "b was not answered: it waits for a card of its own");
    const bAsk = await asks(b);
    assert.equal(bAsk.status, "pending");
    assert.equal(bAsk.viaAskId, null, "its dead link is gone");
    assert.notEqual(bAsk.id, aAsk.id);
    assert.equal((await askCards(w)).length, 2, "b got its own card");
    // Closed (No) variant: c links to b's card; b's ask is closed by hand. b ends with the No; c gets a card of its own.
    const c = await start(w, workflowId);
    assert.equal((await asks(c)).viaAskId, bAsk.id);
    await w.db.owner.update(workflowAsks).set({ status: "no", answeredAt: new Date() }).where(eq(workflowAsks.id, bAsk.id));
    await workflowsJob(w.db.jobs, 60_000, () => new Date());
    await w.idle();
    assert.equal((await runRow(w, b)).status, "failed", "b: the owner's No");
    assert.equal((await runRow(w, c)).status, "waiting_owner");
    const cAsk = await asks(c);
    assert.equal(cAsk.status, "pending");
    assert.equal(cAsk.viaAskId, null);
    assert.equal((await askCards(w)).length, 3);
    // A run whose ask row is gone altogether is re-driven too (it posts a card). A healthy waiting run is left alone.
    await w.db.owner.delete(workflowAsks).where(eq(workflowAsks.id, cAsk.id));
    const quiet = await workflowsJob(w.db.jobs, 60_000, () => new Date());
    await w.idle();
    assert.match(quiet, /redriven 1\b/, quiet);
    assert.equal((await asks(c)).status, "pending");
    assert.equal((await askCards(w)).length, 4);
    const again = await workflowsJob(w.db.jobs, 60_000, () => new Date());
    assert.doesNotMatch(again, /redriven/, "nothing stranded now: a healthy waiting run is not touched");
    assert.equal(mail.sent.length, 1);
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-old-card-cannot-answer-new-question", { invariants: false }, async (w) => {
  const SECOND = "second.person@example.com";
  try {
    await setFree(w, true);
    await w.human.newChat();
    const mail = useFakeMail();
    const two = emailBlock({ to: ["session.client_email", "session.second_email"] });
    const { workflowId } = await inTx(w, (tx) =>
      workflowStore.create(tx, w.user.id, { name: "Two", definition: { blocks: [two], startValues: [...START, "session.second_email"] }, schedule: null } as never));
    await allow(w, workflowId);
    const r = await inTx(w, (tx) => workflowStore.start(tx, w.user.id, workflowId, { trigger: "manual", chatId: w.human.chatId, values: { ...VALUES, "session.second_email": SECOND } }));
    await w.idle();
    const id = r.workflowRunId;
    const oldAsk = (await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, id)))[0]!;
    // Free mode goes off, the owner presses Yes: the run asks again (a NEW question, for both addresses).
    await setFree(w, false);
    await w.human.click("Yes");
    await w.idle();
    const rows = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.workflowRunId, id));
    assert.equal(rows.length, 1);
    const fresh = rows[0]!;
    assert.equal(fresh.status, "pending");
    assert.notEqual(fresh.id, oldAsk.id, "the new question has a new id");
    // The OLD card's button (old id) answers "closed": it changes nothing, sends nothing, the new question stays open.
    assert.equal(await inTx(w, (tx) => answerOwnerAskLocked(tx, w.user.id, oldAsk.id, true)), null);
    assert.equal((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.id, fresh.id)))[0]!.status, "pending");
    assert.equal((await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.id, oldAsk.id))).length, 0);
    assert.equal((await runRow(w, id)).status, "waiting_owner");
    assert.equal(mail.sent.length, 0);
    // The new card works.
    assert.ok(await inTx(w, (tx) => answerOwnerAskLocked(tx, w.user.id, fresh.id, true)));
  } finally {
    setEngineDeps(null);
  }
});

scenario("workflow-skill-hooks-respect-rollback", { world: { wa: { rotate: false, newOnTop: false } }, invariants: { skip: ["I6" as const] } }, async (w) => {
  const { skillExecutor, stopSkillRuns } = await import("@/lib/workflows/executors");
  const { onRunStatus } = await import("@/lib/runs");
  await waOrder(w, "message chinnu saying hi on whatsapp", { save: "message a contact" });
  const wa = (await savedSubagent(w)).id;
  await setFree(w, true);
  const started: string[] = [];
  setRunStarter({ start: async (_u, s) => { started.push(s.run_id); return true; } });
  const events: string[] = [];
  const off = onRunStatus((id, st) => events.push(`${id}:${st}`));
  try {
    const ctx = async (tx: Tx) => {
      const { createWorkSession } = await import("@orchesh/db");
      const s = await createWorkSession(tx, { userId: w.user.id, title: "wf test", kind: "workflow" });
      return { userId: w.user.id, sessionId: typeof s === "string" ? s : (s as { id: string }).id, workflowId: uuidv7(), workflowRunId: uuidv7(), chatId: null, free: true } as never;
    };
    const block = { kind: "skill", id: "s1", label: "Say hi", subagentId: wa, inputs: {}, outputs: [], onFail: "stop" } as never;
    const scope = { get: async () => null, file: async () => null, put: async () => undefined } as never;
    const wait = async () => { await new Promise((ok) => setTimeout(ok, 500)); await w.idle(); };
    // (5) a SAVEPOINT that made the run rolls back, the outer transaction commits: the hook fires but starts nothing.
    await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      await tx.transaction(async (sp) => { await skillExecutor.run(sp, await ctx(sp), block, scope); throw new Error("inner"); }).catch(() => undefined);
    }));
    await wait();
    assert.deepEqual(started, [], "the run does not exist: it is not started");
    // (5) a run that has ended before the hook fires is not started either; (6) its stop is told after the commit.
    const ended = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const r = await skillExecutor.run(tx, await ctx(tx), block, scope);
      await stopSkillRuns(tx, w.user.id, (r as { runIds: string[] }).runIds);
      return r as { runIds: string[] };
    }));
    await wait();
    assert.deepEqual(started, [], "an ended run is not started");
    assert.deepEqual(events, [`${ended.runIds[0]}:stopped`], "committed stop: listeners hear it");
    // A live run is started; (6) a stop in a transaction that ROLLS BACK tells nobody.
    const live = await w.as(() => withUser(appDb(), w.user.id, async (tx) => (await skillExecutor.run(tx, await ctx(tx), block, scope)) as { runIds: string[] }));
    await wait();
    assert.deepEqual(started, live.runIds, "a live run is started");
    events.length = 0;
    await assert.rejects(w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      await stopSkillRuns(tx, w.user.id, live.runIds);
      throw new Error("outer");
    })), /outer/);
    await wait();
    assert.deepEqual(events, [], "a rolled-back stop is not announced");
  } finally {
    off();
    setRunStarter(null);
  }
});
