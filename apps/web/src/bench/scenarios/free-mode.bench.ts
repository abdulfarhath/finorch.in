/**
 * D-free (8 Dec 2026): FREE MODE bench. The bench default is OFF (harness/env.ts FINORCH_FREE_DEFAULT=off); each row here
 * switches it ON for its user (users.settings.freeMode) except the rows that prove OFF restores the old behaviour. Every row
 * fails without its fix (the proof is in the lane report: the fix of that row reverted, the row red).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, auditLog, eq, gateEvents, isNull, memories, rules, sql, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { beginExtend, canExtend } from "@/lib/engine/extend";
import { putTaskState } from "@orchesh/db";
import { scopeRunValues } from "@/lib/start-values";
import { proposeFromOrder } from "@/lib/order-values";
import { lastRun, runById, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const ASK_RULE = "Before any final send, show me the message and ask me to confirm.";

const setFree = (w: World, on: boolean) =>
  w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
const audits = (w: World, action: string) => w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, action)));
const autoRows = async (w: World, action: string) => (await audits(w, action)).filter((r) => r.actor === "code" && /auto \(free mode\)/.test(r.target ?? ""));
const cards = async (w: World) => w.human.cards();
const noYesCard = async (w: World) => assert.equal(await w.human.button(/^Yes/), undefined, "no Yes card");
const askRule = (w: World) => w.db.owner.insert(memories).values({ userId: w.user.id, scope: "me", scopeKey: null, text: ASK_RULE, status: "approved", source: "command" });
/** The explorer requests (what the model read) that carry the rule text. */
const rulesSeen = (w: World) => w.model.log.filter((r) => r.tool === "explore_act" && r.text.includes(ASK_RULE)).length;

/** A training run on a custom page (its own host, allowed) driven by `script`: the engine path of a chat start. */
async function startOn(w: World, host: string, goal: string, o: { allow?: boolean } = {}): Promise<string> {
  if (o.allow !== false) await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${host}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: host, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${host}/` } as never);
  await w.idle();
  return runId;
}

const PAY_HTML = (extra: string) => `<!doctype html><html><head><title>Fee</title></head><body><main><h1>Fee payment</h1>
<p>Amount due 500. Your saved card is used.</p>${extra}<button id="pay" onclick="window.__fixture.log('paid', {}); document.body.innerHTML = '<main><h1>Payment received</h1><p>Receipt 500.</p><a href=/>Back to fees</a><button>Download receipt</button></main>'">Pay now</button></main></body></html>`;
const OTP_HTML = `<!doctype html><html><head><title>Verify</title></head><body><main><h1>Verify</h1>
<label>Enter OTP <input aria-label="Enter OTP" type="text" autocomplete="one-time-code"></label>
<button onclick="window.__fixture.log('verified', {})">Verify OTP</button></main></body></html>`;

/** A scripted explorer for a one-button page: click the named button once, then done. */
const clickOnce = (button: RegExp) => (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
  const b = v.rows.find((r) => r.role === "button" && button.test(r.label ?? ""));
  if (b && !v.done.length) return { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) };
  return { op: "DONE", reason: "done" };
};
const script = (w: World, button: RegExp) => w.model.use({ explore_act: (req) => clickOnce(button)(viewOf(req)) });

// ── ON: the gates that ask are passed by code ─────────────────────────────────────────────────────────────────

scenario("send-clicks-without-asking-training", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  await w.human.say(WA);
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "the Send was clicked with no Yes");
  await noYesCard(w);
  const t = (await cards(w)).map((c) => c.t);
  assert.ok(!t.includes("field_review"), "no field-review card");
  assert.ok(!(await cards(w)).some((c) => c.t === "your_turn"), "no your-turn card");
  assert.equal((await autoRows(w, "run.approve_click")).length, 1, "one audit row: actor code, auto (free mode)");
  assert.ok((await runById(w, (await lastRun(w))!.id))?.loopState.training?.steps.some((s) => s.gate === "SUBMIT"), "the Send step is still saved");
});

scenario("send-clicks-without-asking-replay", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" }); // learned with free mode OFF (the bench default): asked as before
  const sub = await savedSubagent(w);
  await setFree(w, true);
  const sent0 = w.sent().length;
  const run = await runSkill(w, sub.id, WA);
  await w.idle();
  assert.equal(w.sent().length - sent0, 1, "the replay clicked Send with no Yes");
  await noYesCard(w);
  assert.ok(!(await cards(w)).some((c) => c.t === "field_review" && c.data.runId === run!.id), "no field-review card in the replay");
  assert.equal((await runById(w, run!.id))?.status, "done");
  assert.equal((await autoRows(w, "run.approve_click")).length, 1);
});

// Owner decision (8 Dec, newest): "Pay stays mine". A saved-card page (no field to type) is the case that used to be auto-paid.
scenario("free-mode-never-auto-pays-even-with-a-saved-card", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("pay.test", () => ({ html: PAY_HTML("") }));
  script(w, /^pay now$/i);
  const id = await startOn(w, "pay.test", "pay the fee on pay.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0, "Pay now was never pressed by code");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "PAYMENT", "a PAYMENT gate is open");
  assert.ok((await cards(w)).some((c) => c.t === "your_turn" && /PAYMENT/.test(JSON.stringify(c.data))), "a your-turn PAYMENT card asks the owner");
  await noYesCard(w);
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
  // The owner's own press works as before free mode: the page is paid by hand, then continue closes the gate.
  await w.human.pressInPage("#pay");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 1, "the owner's own Pay press went through");
});

scenario("pay-page-with-a-card-field-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("pay.test", () => ({ html: PAY_HTML('<label>Card number <input aria-label="Card number" type="text"></label>') }));
  script(w, /^pay now$/i);
  const id = await startOn(w, "pay.test", "pay the fee on pay.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0, "no payment pressed: the card number is the owner's");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.ok((await cards(w)).some((c) => c.t === "your_turn"), "the owner is asked");
});

scenario("otp-still-asks-in-free-mode", { world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("otp.test", () => ({ html: OTP_HTML }));
  script(w, /^verify otp$/i);
  const id = await startOn(w, "otp.test", "verify on otp.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "verified").length, 0, "the OTP page was not pressed through");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "OTP", "an OTP gate is open");
  assert.ok((await cards(w)).some((c) => c.t === "your_turn" && /OTP/.test(JSON.stringify(c.data))), "a your-turn OTP card asks the owner");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
});

// ── ON: loops, sites, government, memory ──────────────────────────────────────────────────────────────────────

/** What [Use skill + learn the extra] does (lane X): a training run for the order, its values, the extend plan, the start. */
async function startExtend(w: World, subagentId: string, repeatCount: number): Promise<string> {
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: WA, startUrl: "https://whatsapp.test/" });
    await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null, chatId });
    await proposeFromOrder(tx, { userId: w.user.id, sessionId: session.id, runId }, WA);
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal: WA, site: "whatsapp.test", status: "open" });
    await beginExtend(tx, { id: w.user.id }, runId, { extendOf: subagentId, repeatCount });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: WA, start_url: "https://whatsapp.test/" } as never);
  await w.idle();
  return runId;
}

// I3 is skipped: with no Yes in between, a loop's Send is clicked at once, so the progress frame of "type the message" is read after the page
// already sent it (the box is empty again). The sends themselves are asserted below, one by one.
scenario("loop-of-9-runs-without-yes", { invariants: { skip: ["I3", "I6"] }, timeout: 120_000, world: NO_ROTATE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  await setFree(w, true);
  const sent0 = w.sent().length;
  const id = await startExtend(w, sub.id, 9);
  assert.equal(w.sent().length - sent0, 9, "nine sends with no question");
  await noYesCard(w);
  assert.ok(!(await w.human.button(/^one at a time/)), "no loop card");
  assert.equal((await runById(w, id))?.status, "done");
  assert.equal((await autoRows(w, "run.approve_click")).length, 9, "each send has its own audit row (code, auto (free mode))");
});

scenario("repeat-cap-is-1000-in-free-mode-and-20-off", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const can = (n: number) => w.as(() => withUser(appDb(), w.user.id, (tx) => canExtend(tx, sub.id, n)));
  assert.equal((await can(25)).ok, false, "OFF: 25 is over the cap of 20");
  await setFree(w, true);
  assert.equal((await can(25)).ok, true, "ON: 25 is allowed");
  assert.equal((await can(1000)).ok, true, "ON: the cap is 1000");
  assert.equal((await can(1001)).ok, false, "ON: 1001 is still a runaway");
});

const SUBMIT_HTML = `<!doctype html><html><head><title>Return</title></head><body><main><h1>File return</h1>
<p>Review your details.</p><button id="sub" onclick="window.__fixture.log('submitted', {})">Submit</button></main></body></html>`;

/** Runs `fn` with ORCHESH_GOV_AUTOMATION=fill (R12 allows filling on a government portal), then puts the old value back. */
async function withGovFill<T>(fn: () => Promise<T>): Promise<T> {
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  process.env.ORCHESH_GOV_AUTOMATION = "fill";
  try { return await fn(); } finally { if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old; }
}

scenario("free-mode-does-not-change-r12", {}, async (w) => {
  const chatId = await w.human.newChat();
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "reg.gov.in", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await setFree(w, true);
  await assert.rejects(() => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    return startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "fill the form", startUrl: "https://reg.gov.in/" });
  })), /government portal/, "free mode ON: a government portal is still prepare only (ORCHESH_GOV_AUTOMATION=off)");
});

scenario("free-mode-gov-submit-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT_HTML }));
  script(w, /^submit$/i);
  const id = await withGovFill(() => startOn(w, "reg.gov.in", "file the return on reg.gov.in"));
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 0, "Submit was not pressed by code on a government portal");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  assert.ok(await w.human.button(/^Yes/), "Click Submit? [Yes] is asked");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
});

scenario("new-site-auto-allowed", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  await w.human.say("message chinnu saying hi on whatsapp");
  await w.idle();
  // A site with no rule at all: the chat's start is not held for a rule card.
  const host = "fresh.test";
  w.browser.serve(host, () => ({ html: PAY_HTML("") }));
  const r = await w.human.action({ type: "teach_start", mode: "training", taskText: "check the fee on fresh.test", startUrl: `https://${host}/` });
  await w.idle();
  const [rule] = await w.db.owner.select().from(rules).where(and(eq(rules.userId, w.user.id), eq(rules.domain, host)));
  assert.ok(rule?.approvedAt && rule.verdict === "allow", `an allow rule was confirmed by code (${JSON.stringify(r).slice(0, 120)})`);
  assert.ok(!(await cards(w)).some((c) => c.t === "rule_confirm"), "no site rule card");
  assert.equal((await autoRows(w, "rule.confirm")).length, 1, "audited: code, auto (free mode)");
  assert.equal((await lastRun(w))?.goal, "check the fee on fresh.test", "the run started");
});

scenario("memory-ask-rule-ignored", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await askRule(w);
  await setFree(w, true);
  await w.human.say(WA);
  await w.idle();
  assert.ok(w.model.log.some((r) => r.tool === "explore_act"), "the explorer ran");
  assert.equal(rulesSeen(w), 0, "the ask-before-send rule never reached the explorer");
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "the message was sent");
  const [m] = await w.db.owner.select().from(memories).where(eq(memories.userId, w.user.id));
  assert.equal(m?.status, "approved", "the memory is kept as it was, never deleted");
});

// ── OFF restores every restriction ────────────────────────────────────────────────────────────────────────────

scenario("free-mode-off-asks-as-before", { world: NO_ROTATE }, async (w) => {
  await askRule(w);
  await setFree(w, false); // an explicit OFF (the bench default is OFF too)
  await w.human.say(WA);
  await w.idle();
  assert.equal((await lastRun(w))?.status, "ready_to_submit", "training stops at the field review before Send");
  assert.equal(w.sent().length, 0, "nothing sent before the owner's go-ahead");
  assert.ok(rulesSeen(w) > 0, "the ask-before-send rule reaches the explorer again");
  await w.human.pressInPage('button[aria-label="Send"]');
  await w.human.action({ type: "field_review_confirm", runId: (await lastRun(w))!.id });
  await w.human.save("message a contact");
  const sub = await savedSubagent(w);
  const sent0 = w.sent().length;
  const run = await runSkill(w, sub.id, WA);
  assert.equal(run?.status, "ready_to_submit", "the replay stops before Send");
  await w.human.action({ type: "field_review_confirm", runId: run!.id });
  assert.equal(w.sent().length, sent0, "the replay waits for Yes");
  assert.ok(await w.human.button("Yes"), "Click Send? [Yes] is asked");
  await w.human.yes();
  assert.equal(w.sent().length, sent0 + 1);
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "no auto-approval");
  const can = (n: number) => w.as(() => withUser(appDb(), w.user.id, (tx) => canExtend(tx, sub.id, n)));
  assert.equal((await can(25)).ok, false, "the repeat cap is 20 again");
  const reg = "reg2.gov.in";
  const chatId = w.human.chatId!;
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: reg, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await assert.rejects(() => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    return startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "x", startUrl: `https://${reg}/` });
  })), /government portal/, "government portals are prepare only again");
  const r = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    return startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: "x", startUrl: "https://unknown.test/" }).then(() => "started", (e: Error) => e.message);
  }));
  assert.match(r, /no confirmed site rule/, "a new site needs its rule confirmed again");
});
