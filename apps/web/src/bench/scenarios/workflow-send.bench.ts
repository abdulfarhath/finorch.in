/**
 * #14 (D-wf1) bench: the email and HTTP blocks of a workflow. The engine is another builder's, so each row inserts the
 * workflow, its signed version and a run row directly, then calls the executors with a real RLS transaction, a fake mail
 * sender and a fake HTTP transport (no network, no real mail). Owner answers go through the REAL card button
 * (`human.click("Yes")` -> chat/actions.ts `wf_ask_answer`). Every row fails without its fix (proofs: the lane report).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { agents, and, eq, saveWorkflowVersion, sql, uuidv7, withUser, workflowAsks, workflowRuns, workflowTargets, workflowVersions, workflows, type Tx } from "@orchesh/db";
import type { WorkflowBlock } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { cardLine } from "@/lib/brain/context";
import { userSession } from "@/lib/orchestrator-chat";
import { makeEmailExecutor } from "@/lib/workflows/email";
import { addAllowedHost, makeHttpExecutor } from "@/lib/workflows/http";
import { onOwnerAnswered, answerOwnerAsk, type OwnerAnswer } from "@/lib/workflows/owner-ask";
import { normalizeAddress, targetHash } from "@/lib/workflows/targets";
import type { BlockResult, HttpTransport, MailSender, OutgoingMail, WorkflowCtx, WorkflowScope } from "@/lib/workflows/types";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

type EmailBlock = Extract<WorkflowBlock, { kind: "email" }>;
type HttpBlock = Extract<WorkflowBlock, { kind: "http" }>;

const CLIENT = "chinnu.kumar@example.com";
const OTHER = "second.person@example.org";
const NAME = "Chinnu Kumar";
const PERIOD = "November 2026";

// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};
const as = <T>(w: World, fn: (tx: Tx) => Promise<T>, userId = w.user.id) => w.as(() => withUser(appDb(), userId, fn));

const emailBlock = (o: Partial<EmailBlock> = {}): EmailBlock => ({
  id: "b1", label: "Email the client", onFail: "stop", inputs: {}, kind: "email", to: ["session.client_email"],
  subject: "GSTR-2B for {session.period}", body: "Hello {session.client_name}, the file for {session.period} is attached.", attachments: ["file.gstr2b"], ...o,
});
const httpBlock = (url: string, o: Partial<HttpBlock> = {}): HttpBlock => ({
  id: "b2", label: "Tell the office", onFail: "stop", inputs: {}, kind: "http", url, method: "POST", body: { period: "session.period" }, ...o,
});

/** A workflow with one block, its signed version and a run. */
async function makeWorkflow(w: World, block: WorkflowBlock, userId = w.user.id): Promise<{ ctx: WorkflowCtx; run: () => Promise<WorkflowCtx> }> {
  const { workflowId, sessionId, chatId } = await as(w, async (tx) => {
    const wf = uuidv7();
    await tx.insert(workflows).values({ id: wf, userId, name: "Monthly GST" });
    const s = await userSession(tx, userId);
    await saveWorkflowVersion(tx, {
      workflowId: wf, userId,
      // LOW-1: a start value is a session name; the file the mail attaches is made by an earlier skill block (the blocks under test are run by hand).
      definition: {
        blocks: [{ kind: "skill", id: "b0", label: "Get the file", onFail: "stop", inputs: {}, subagentId: "0190a000-0000-7000-8000-000000000001", outputs: ["file.gstr2b"] }, block],
        startValues: ["session.client_email", "session.client_name", "session.period", "session.second_email"],
      },
    });
    return { workflowId: wf, sessionId: s.id, chatId: s.chatId as string };
  }, userId);
  const newRun = () => as(w, async (tx) => {
    const [v] = await tx.select({ id: workflowVersions.id }).from(workflowVersions).where(eq(workflowVersions.workflowId, workflowId));
    const id = uuidv7();
    await tx.insert(workflowRuns).values({ id, userId, workflowId, versionId: v!.id, sessionId, chatId, trigger: "manual" });
    return { userId, workflowId, workflowRunId: id, sessionId, chatId, free: true } satisfies WorkflowCtx;
  }, userId);
  return { ctx: await newRun(), run: newRun };
}

function fakeScope(vals: Record<string, string> = {}): WorkflowScope & { vals: Record<string, string> } {
  const v: Record<string, string> = {
    "session.client_email": CLIENT, "session.client_name": NAME, "session.period": PERIOD, "session.second_email": OTHER, ...vals,
  };
  return {
    vals: v,
    async get(n) { return v[n] ?? null; },
    async put(n, _l, x) { v[n] = x; },
    async file(n) { return n === "file.gstr2b" ? { fileName: "gstr2b.xlsx", mime: "application/vnd.ms-excel", bytes: new Uint8Array([7, 8, 9]) } : null; },
  };
}

function fakeMail() {
  const sent: OutgoingMail[] = [];
  const sender: MailSender = { async name() { return "Gmail"; }, async send(_t, _u, m) { sent.push(m); return { ok: true }; } };
  return { sent, ex: makeEmailExecutor({ sender }) };
}

const kind = (r: BlockResult) => (r.kind === "ended" ? `${r.kind}:${r.outcome}` : r.kind);
const answers: OwnerAnswer[] = [];
onOwnerAnswered(async (_tx, a) => { answers.push(a); });

const ownerCards = async (w: World) => (await w.human.cards()).filter((c) => JSON.stringify(c.data).includes("wf_ask_answer"));
const modelSaw = (w: World, s: string) => w.model.log.some((r) => r.text.includes(s));

// ── #14: the values are filled by CODE; every stored thing the brain reads holds names only ───────────────────────

scenario("email-block-values-by-code-not-ai", { invariants: false }, async (w) => {
  await setFree(w, true);
  await w.human.newChat();
  const { ctx } = await makeWorkflow(w, emailBlock());
  // The owner already allowed this recipient for this workflow, so nothing asks: this row is about WHO fills the values.
  await as(w, (tx) => tx.insert(workflowTargets).values({ id: uuidv7(), userId: w.user.id, workflowId: ctx.workflowId, kind: "email", targetHash: targetHash(w.user.id, "email", normalizeAddress(CLIENT)), verdict: "allow" }));
  const { sent, ex } = fakeMail();
  const r = await as(w, (tx) => ex.run(tx, { ...ctx, chatId: w.human.chatId! }, emailBlock(), fakeScope()));
  assert.equal(kind(r), "ended:done");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]!.to, [CLIENT], "the real address was filled by code");
  assert.equal(sent[0]!.subject, `GSTR-2B for ${PERIOD}`);
  assert.equal(sent[0]!.text, `Hello ${NAME}, the file for ${PERIOD} is attached.`);
  assert.deepEqual([...sent[0]!.attachments[0]!.bytes], [7, 8, 9], "the file came by name through the scope");
  // The stored definition (what the brain / editor read) holds names only.
  const [v] = await w.db.owner.select().from(workflowVersions).where(eq(workflowVersions.workflowId, ctx.workflowId));
  const stored = JSON.stringify(v!.definition);
  for (const real of [CLIENT, NAME, PERIOD, "example.com"]) assert.ok(!stored.includes(real), `the stored definition has no "${real}"`);
  assert.match(stored, /session\.client_email/);
  // The AI drafted a text with the real value in it: refused, nothing sent.
  for (const body of [`Dear ${NAME.split(" ")[0]}, the file is attached.`, `Write to ${CLIENT}`]) {
    const before: number = sent.length;
    const bad = await as(w, (tx) => ex.run(tx, ctx, emailBlock({ body }), fakeScope()));
    assert.equal(kind(bad), "ended:failed");
    assert.match(bad.kind === "ended" ? (bad.note ?? "") : "", /real value/);
    assert.equal(sent.length, before, "a text with a real value is never sent");
  }
  // No model request ever carried a real value.
  await w.human.say("what did the workflow do?");
  assert.ok(w.model.log.length > 0, "the brain did take a turn (so the scan below means something)");
  for (const real of [CLIENT, NAME, "chinnu.kumar"]) assert.ok(!modelSaw(w, real), `no model request holds "${real}"`);
});

// ── #14: ask once, per workflow ───────────────────────────────────────────────────────────────────────────────────

scenario("email-new-recipient-asks-once", { invariants: false }, async (w) => {
  await setFree(w, true);
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const wfA = await makeWorkflow(w, emailBlock());
  const { sent, ex } = fakeMail();
  const run = (ctx: WorkflowCtx, scope = fakeScope(), b = emailBlock()) => as(w, (tx) => ex.run(tx, { ...ctx, chatId }, b, scope));

  // 1. A new recipient: ONE card to the owner, nothing sent.
  const first = await run(wfA.ctx);
  assert.equal(first.kind, "ask_owner");
  assert.equal(sent.length, 0, "nothing sent before the Yes");
  assert.equal((await ownerCards(w)).length, 1, "one card");
  const card = (await ownerCards(w))[0]!;
  assert.match(String(card.data.markdown), new RegExp(CLIENT.replace(/\./g, "\\.")), "the owner's card shows the address");
  // The brain's view of that card and every model request: no address.
  assert.ok(!cardLine(card).includes("@"), "the brain's one-line view of the card holds no address");
  await w.human.say("thanks");
  assert.ok(w.model.log.length > 0, "the brain did take a turn (so the scan below means something)");
  assert.ok(!modelSaw(w, CLIENT) && !modelSaw(w, "chinnu.kumar"), "no model request holds the address");
  // The run is asked again while it waits: the same ask, no second card.
  const again = await run(wfA.ctx);
  assert.equal(again.kind, "ask_owner");
  assert.equal(again.kind === "ask_owner" && first.kind === "ask_owner" && again.askId, first.kind === "ask_owner" && first.askId);
  assert.equal((await ownerCards(w)).length, 1, "still one card");

  // 2. The owner presses Yes on the real card: the answer is saved and the engine's hook runs.
  await w.human.click("Yes");
  assert.equal(answers.at(-1)?.workflowRunId, wfA.ctx.workflowRunId);
  assert.equal(answers.at(-1)?.yes, true);
  const resumed = await run(wfA.ctx);
  assert.equal(kind(resumed), "ended:done", "Yes -> sent");
  assert.deepEqual(sent.map((m) => m.to), [[CLIENT]]);
  // A second press of the same Yes does nothing.
  assert.equal(await as(w, (tx) => answerOwnerAsk(tx, w.user.id, first.kind === "ask_owner" ? first.askId : "", true)), null);

  // 3. A second run of the same workflow to the same recipient: sent, no ask.
  const cardsBefore = (await ownerCards(w)).length;
  const run2 = await wfA.run();
  assert.equal(kind(await run(run2)), "ended:done");
  assert.equal(sent.length, 2);
  assert.equal((await ownerCards(w)).length, cardsBefore, "no new card for a known recipient");

  // 4. A different recipient asks again.
  const run3 = await wfA.run();
  const other = await run(run3, fakeScope({ "session.client_email": OTHER }));
  assert.equal(other.kind, "ask_owner");
  assert.equal(sent.length, 2);
  assert.equal((await ownerCards(w)).length, cardsBefore + 1);

  // 5. Another workflow, the same recipient as before: asks again (the answer is per workflow).
  const wfB = await makeWorkflow(w, emailBlock({ id: "b9" }));
  const b = await run(wfB.ctx, fakeScope(), emailBlock({ id: "b9" }));
  assert.equal(b.kind, "ask_owner");
  assert.equal(sent.length, 2);

  // 6. No: the block fails; a later run to that address fails without asking again.
  await w.human.click("No");
  assert.equal(answers.at(-1)?.yes, false);
  const denied = await run(wfB.ctx, fakeScope(), emailBlock({ id: "b9" }));
  assert.equal(kind(denied), "ended:failed");
  const cardsNo = (await ownerCards(w)).length;
  const wfBRun2 = await wfB.run();
  assert.equal(kind(await run(wfBRun2, fakeScope(), emailBlock({ id: "b9" }))), "ended:failed");
  assert.equal((await ownerCards(w)).length, cardsNo, "a denied recipient is not asked again");
  assert.equal(sent.length, 2);

  // 7. Free mode OFF: every send asks (D-cc2), even a known recipient.
  await setFree(w, false);
  const off = await wfA.run();
  const offAsk = await as(w, (tx) => ex.run(tx, { ...off, free: false, chatId }, emailBlock(), fakeScope()));
  assert.equal(offAsk.kind, "ask_owner", "free mode off asks for a known recipient too");
  await w.human.click("Yes");
  assert.equal(kind(await as(w, (tx) => ex.run(tx, { ...off, free: false, chatId }, emailBlock(), fakeScope()))), "ended:done");
  assert.equal(sent.length, 3);
});

// ── #14: the SSRF guard and the allowlist ─────────────────────────────────────────────────────────────────────────

const HOSTS: Record<string, string[]> = {
  "loop.example.net": ["127.0.0.1"],
  "ten.example.net": ["10.1.2.3"],
  "meta.example.net": ["169.254.169.254"],
  "six.example.net": ["::1"],
  "mapped.example.net": ["::ffff:127.0.0.1"],
  "mixed.example.net": ["93.184.216.34", "192.168.0.7"],
  "hooks.example.net": ["93.184.216.34"],
  "unlisted.example.net": ["93.184.216.34"],
};
const resolve = async (h: string) => HOSTS[h] ?? [];

function fakeHttp() {
  const calls: Parameters<HttpTransport["request"]>[0][] = [];
  const transport: HttpTransport = { async request(o) { calls.push(o); return { status: 200 }; } };
  return { calls, ex: makeHttpExecutor({ transport, resolve }) };
}

scenario("http-block-ssrf-refused", { invariants: false }, async (w) => {
  await setFree(w, true);
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const { ctx } = await makeWorkflow(w, httpBlock("https://hooks.example.net/in"));
  for (const h of Object.keys(HOSTS).filter((h) => h !== "unlisted.example.net")) assert.ok((await as(w, (tx) => addAllowedHost(tx, w.user.id, h))).ok);
  // An IP literal cannot be put on the list by the settings code; a row written by hand is still refused by the guard.
  assert.equal((await as(w, (tx) => addAllowedHost(tx, w.user.id, "127.0.0.1"))).ok, false);
  for (const raw of ["127.0.0.1", "::1"]) await w.db.owner.execute(sql`insert into http_allowlist (id, user_id, host) values (${uuidv7()}, ${w.user.id}, ${raw})`);
  const { calls, ex } = fakeHttp();
  const run = (url: string) => as(w, (tx) => ex.run(tx, { ...ctx, chatId }, httpBlock(url), fakeScope()));
  const refused: [string, RegExp][] = [
    ["https://loop.example.net/in", /private network/],
    ["https://ten.example.net/in", /private network/],
    ["https://meta.example.net/latest/meta-data", /private network/],
    ["https://six.example.net/in", /private network/],
    ["https://mapped.example.net/in", /private network/],
    ["https://mixed.example.net/in", /private network/],
    ["https://127.0.0.1/in", /private network/],
    ["https://[::1]/in", /private network/], // on the list by hand: only the guard itself can refuse it
    ["https://unlisted.example.net/in", /not on your allowed list/],
    ["http://hooks.example.net/in", /https/],
    ["https://user:pw@hooks.example.net/in", /user name or password/],
    ["https://hooks.example.net:8443/in", /not on your allowed list/],
  ];
  for (const [url, why] of refused) {
    const r = await run(url);
    assert.equal(kind(r), "ended:failed", url);
    assert.match(r.kind === "ended" ? (r.note ?? "") : "", why, url);
  }
  assert.equal(calls.length, 0, "no request was made for any refused URL");
  assert.equal((await ownerCards(w)).length, 0, "a refused URL is not even asked about");

  // Control: the allowed public host asks once (new URL), then goes to the PINNED address with the values filled by code.
  const ask = await run("https://hooks.example.net/in");
  assert.equal(ask.kind, "ask_owner");
  assert.equal(calls.length, 0);
  const urlCard = (await ownerCards(w))[0]!;
  assert.match(String(urlCard.data.markdown), /hooks\.example\.net\/in/, "the owner sees the address");
  assert.ok(!cardLine(urlCard).includes("example.net"), "the brain view of the card holds no address");
  await w.human.say("ok");
  assert.ok(w.model.log.length > 0 && !modelSaw(w, "hooks.example.net"), "no model request holds the web address");
  await w.human.click("Yes");
  const go = await run("https://hooks.example.net/in");
  assert.equal(kind(go), "ended:done");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.ip, "93.184.216.34", "the transport connects to the checked address");
  assert.equal(calls[0]!.url.hostname, "hooks.example.net");
  assert.deepEqual(JSON.parse(calls[0]!.json), { period: PERIOD }, "the body was filled by code from the value name");
  // The same host with another path is a new URL for this workflow.
  assert.equal((await run("https://hooks.example.net/other")).kind, "ask_owner");
});

// ── #14: another user's workflow ──────────────────────────────────────────────────────────────────────────────────

scenario("http-other-users-workflow-refused", { invariants: false }, async (w) => {
  await setFree(w, true);
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const url = "https://hooks.example.net/in";
  const a = await makeWorkflow(w, httpBlock(url));
  const aEmail = await makeWorkflow(w, emailBlock());
  await as(w, (tx) => addAllowedHost(tx, w.user.id, "hooks.example.net"));
  const { ex } = fakeHttp();
  const sentA = fakeMail();
  // A's own run asks (so there is a pending ask of A that B must not answer).
  const ask = await as(w, (tx) => ex.run(tx, { ...a.ctx, chatId }, httpBlock(url), fakeScope()));
  assert.equal(ask.kind, "ask_owner");
  const askId = ask.kind === "ask_owner" ? ask.askId : "";
  const mailAsk = await as(w, (tx) => sentA.ex.run(tx, { ...aEmail.ctx, chatId }, emailBlock(), fakeScope()));
  assert.equal(mailAsk.kind, "ask_owner");

  // User B.
  const b = uuidv7();
  await w.db.owner.execute(sql`insert into users (id, email, name, email_verified, settings) values (${b}, ${`other-${b}@bench.test`}, 'Other', true, ${JSON.stringify({ freeMode: true })}::jsonb)`);
  // B cannot read A's workflow, runs, version, asks or answers.
  const seen = await as(w, async (tx) => ({
    wf: await tx.select().from(workflows).where(eq(workflows.id, a.ctx.workflowId)),
    runs: await tx.select().from(workflowRuns).where(eq(workflowRuns.workflowId, a.ctx.workflowId)),
    asks: await tx.select().from(workflowAsks),
    targets: await tx.select().from(workflowTargets),
  }), b);
  assert.deepEqual([seen.wf.length, seen.runs.length, seen.asks.length, seen.targets.length], [0, 0, 0, 0], "B sees nothing of A (RLS)");
  assert.equal(await as(w, (tx) => answerOwnerAsk(tx, b, askId, true), b), null, "B cannot answer A's ask");
  const [still] = await w.db.owner.select().from(workflowAsks).where(eq(workflowAsks.id, askId));
  assert.equal(still?.status, "pending", "A's ask is still waiting");
  assert.equal(await as(w, async (tx) => (await tx.select().from(workflowTargets).where(and(eq(workflowTargets.workflowId, a.ctx.workflowId)))).length, b), 0);

  // B runs A's HTTP block with A's ids, even with the same host on B's own allowlist, and with free mode on: refused, no request, no ask.
  await as(w, (tx) => addAllowedHost(tx, b, "hooks.example.net"), b);
  const mine = fakeHttp();
  const asksBefore = (await w.db.owner.select().from(workflowAsks)).length;
  const r = await as(w, (tx) => mine.ex.run(tx, { ...a.ctx, userId: b, chatId }, httpBlock(url), fakeScope()), b);
  assert.equal(kind(r), "ended:failed");
  assert.match(r.kind === "ended" ? (r.note ?? "") : "", /workflow was not found/);
  assert.equal(mine.calls.length, 0);
  assert.equal((await w.db.owner.select().from(workflowAsks)).length, asksBefore, "B's attempt made no ask against A's workflow");
  const rm = await as(w, (tx) => makeEmailExecutorFor().run(tx, { ...aEmail.ctx, userId: b, chatId }, emailBlock(), fakeScope()), b);
  assert.equal(kind(rm), "ended:failed", "and not A's email block either");

  // B's allowlist does not apply to A: A has no entry for this other host, B has.
  await as(w, (tx) => addAllowedHost(tx, b, "other.example.net"), b);
  const aRun = await as(w, (tx) => mine.ex.run(tx, { ...a.ctx, chatId }, httpBlock("https://other.example.net/in"), fakeScope()));
  assert.equal(kind(aRun), "ended:failed");
  assert.match(aRun.kind === "ended" ? (aRun.note ?? "") : "", /not on your allowed list/);
  assert.equal(mine.calls.length, 0);
  // And A's list is not B's: B's own list holds only what B added.
  const bList = await as(w, (tx) => tx.execute(sql`select host from http_allowlist order by host`), b);
  assert.deepEqual((bList.rows as { host: string }[]).map((x) => x.host), ["hooks.example.net", "other.example.net"]);
});

function makeEmailExecutorFor() {
  return fakeMail().ex;
}
void agents;
