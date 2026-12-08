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
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, deleteSessionCascade, eq, SessionError, sql, withUser, workflowAsks, workflowRuns, workflowTargets, workSessions, type Tx } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { workflowsJob } from "@/lib/jobs/workflows";
import { setRunStarter, realExecutors } from "@/lib/workflows/executors";
import { makeEmailExecutor } from "@/lib/workflows/email";
import { advance, performSend, recoverSends, resumeFromRun, retryBlock, setEngineDeps } from "@/lib/workflows/engine";
import { tryWorkflowOrder } from "@/lib/workflows/chat";
import { workflowStore } from "@/lib/workflows/store";
import type { MailSender, OutgoingMail } from "@/lib/workflows/types";
import { savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const CLIENT = "chinnu.kumar@example.com";
const NAME = "Chinnu Kumar";
const PERIOD = "November 2026";
const START = ["session.client_email", "session.client_name", "session.period"];
const VALUES = { "session.client_email": CLIENT, "session.client_name": NAME, "session.period": PERIOD };

const inTx = <T>(w: World, fn: (tx: Tx) => Promise<T>) => w.as(() => withUser(appDb(), w.user.id, fn));
const setFree = (w: World, on: boolean) =>
  w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);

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
