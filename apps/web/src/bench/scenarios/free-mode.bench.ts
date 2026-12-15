/**
 * D-free (8 Dec 2026): FREE MODE bench. The bench default is OFF (harness/env.ts FINORCH_FREE_DEFAULT=off); each row here
 * switches it ON for its user (users.settings.freeMode) except the rows that prove OFF restores the old behaviour. Every row
 * fails without its fix (the proof is in the lane report: the fix of that row reverted, the row red).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, auditLog, eq, gateEvents, isNull, memories, rules, runs, sql, users, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { approveCheck } from "@/lib/engine/approve";
import { autoAllowSite } from "@/lib/rules";
import { freeMode, setFreeMode } from "@/lib/policy";
import { beginExtend, canExtend } from "@/lib/engine/extend";
import { putTaskState } from "@orchesh/db";
import { scopeRunValues } from "@/lib/start-values";
import { proposeFromOrder } from "@/lib/order-values";
import { lastRun, runById, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { did, viewOf, type ExplorerView } from "../harness/explorer-policy";
import { alsoStopSite, scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } } as const;
const ASK_RULE = "Before any final send, show me the message and ask me to confirm.";

// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};
const audits = (w: World, action: string) => w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, action)));
const autoRows = async (w: World, action: string) => (await audits(w, action)).filter((r) => r.actor === "code" && /auto \((?:free mode|stop list)\)/.test(r.target ?? ""));
const cards = async (w: World) => w.human.cards();
/** D-paycard: a PAYMENT / DSC / EVC gate asks with the user-step card ([Take control] [Not now]), not the older your-turn card. */
const userStepCard = async (w: World, kind = "PAYMENT") => (await cards(w)).some((c) => c.t === "text"
  && (c.data as { approval?: { kind?: string } }).approval?.kind === kind
  && ((c.data.buttons ?? []) as { action?: { type?: string } }[]).some((b) => b.action?.type === "gate_take_control"));
const noYesCard = async (w: World) => assert.equal(await w.human.approveAsk(), undefined, "no Yes card");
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
  assert.ok(await userStepCard(w), "a PAYMENT card (Take control) asks the owner");
  await noYesCard(w);
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
  // The owner's own press works as before free mode: the page is paid by hand, then continue closes the gate.
  await w.human.pressInPage("#pay");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 1, "the owner's own Pay press went through");
});

/** A one-button page named `label`: pressing it logs `clicked` (free mode ON must never press a money-moving button). */
const BUTTON_HTML = (label: string) => `<!doctype html><html><head><title>Shop</title></head><body><main><h1>Your basket</h1>
<p>Total 500.</p><button onclick="window.__fixture.log('clicked', {})">${label}</button></main></body></html>`;

for (const [label, host] of [["Submit payment", "shop1.test"], ["Place order", "shop2.test"], ["Send money", "shop3.test"], ["Send ₹500", "shop4.test"], ["Submit transaction", "shop5.test"], ["Buy now →", "shop6.test"]] as const) {
  scenario(`free-mode-${label.toLowerCase().replace(/ /g, "-")}-is-a-payment-never-auto-clicked`, { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
    await setFree(w, true);
    w.browser.serve(host, () => ({ html: BUTTON_HTML(label) }));
    script(w, new RegExp(`^${label.replace(/[$()]/g, "\\$&")}$`, "iu"));
    const id = await startOn(w, host, `${label.toLowerCase()} on ${host}`);
    assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, `${label} was never pressed by code`);
    assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
    const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
    assert.equal(open?.kind, "PAYMENT", "a PAYMENT gate is open");
    await noYesCard(w);
    assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
  });
}

// A payment host (PAY_HOST) is the owner's even for a plain "Submit".
scenario("free-mode-payment-host-submit-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("checkout.test", () => ({ html: BUTTON_HTML("Submit") }));
  script(w, /^submit$/i);
  const id = await startOn(w, "checkout.test", "send the form on checkout.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, "Submit was not pressed by code on a payment host");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.ok(await w.human.approveAsk(), "Click Submit? [Yes] is asked");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// M3: an open PAYMENT gate that holds a target is still never approved by approveCheck (button or code).
scenario("free-mode-approve-check-never-opens-a-payment-gate", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("pay.test", () => ({ html: PAY_HTML("") }));
  script(w, /^pay now$/i);
  const id = await startOn(w, "pay.test", "pay the fee on pay.test");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "PAYMENT");
  const ls = (await runById(w, id))!.loopState;
  const tr = ls.training!;
  tr.phase = "gate";
  tr.gate = { ...(tr.gate ?? { kind: "PAYMENT", sig: "0123456789abcdef", stepId: "s01" }), kind: "PAYMENT", sig: tr.gate?.sig && /^[0-9a-f]{16}$/.test(tr.gate.sig) ? tr.gate.sig : "0123456789abcdef", target: { role: "button", label: "Pay now" } } as typeof tr.gate;
  await w.db.owner.update(runs).set({ loopState: ls }).where(eq(runs.id, id));
  const r = await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, id, open!.id)));
  assert.deepEqual(r, { ok: false, why: "closed" }, "a PAYMENT gate is never approved");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0);
});

// M4: a government or payment host is never confirmed by code: it stays the owner's R5 confirm.
scenario("free-mode-auto-allow-skips-gov-and-payment-hosts", {}, async (w) => {
  await setFree(w, true);
  const allow = (host: string) => w.as(() => withUser(appDb(), w.user.id, (tx) => autoAllowSite(tx, { id: w.user.id }, host)));
  assert.equal(await allow("reg.gov.in"), false, "a government host is not auto-allowed");
  assert.equal(await allow("tax.nic.in"), false);
  assert.equal(await allow("pay.test"), false, "a payment host is not auto-allowed");
  assert.equal(await allow("checkout.shop.test"), false);
  const made = (await w.db.owner.select().from(rules).where(eq(rules.userId, w.user.id))).filter((r) => /gov\.in$|nic\.in$|^pay\.test$|^checkout\./.test(r.domain));
  assert.equal(made.length, 0, "no rule row was made for them");
  assert.equal(await allow("fresh.test"), true, "an ordinary new site still is");
});

scenario("pay-page-with-a-card-field-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("pay.test", () => ({ html: PAY_HTML('<label>Card number <input aria-label="Card number" type="text"></label>') }));
  script(w, /^pay now$/i);
  const id = await startOn(w, "pay.test", "pay the fee on pay.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0, "no payment pressed: the card number is the owner's");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.ok(await userStepCard(w), "the owner is asked (a PAYMENT card with Take control)");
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
<p>Review your details.</p><button id="sub" onclick="window.__fixture.log('submitted', {}); document.body.innerHTML = '<main><h1>Return filed</h1><p>Receipt 42.</p><a href=/>Back to home</a><button>Download receipt</button></main>'">Submit</button></main></body></html>`;

/** A two-page form: [Next] shows the Submit page (so a saved skill has one ordinary step before its Submit gate). */
const TWO_PAGE_HTML = `<!doctype html><html><head><title>Return</title></head><body><main><h1>Return, step 1</h1><button onclick="nxt()">Next</button></main>
<script>function nxt() { document.body.innerHTML = ${JSON.stringify(SUBMIT_HTML.replace(/^[\s\S]*<body>|<\/body>[\s\S]*$/g, ""))}; }</script></body></html>`;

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
  assert.ok(await w.human.approveAsk(), "Click Submit? [Yes] is asked");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
});

// Round 4/5 (L3): the run's own domains hold only the clean host (start.test); the page there reports a government host (harness hostOverride).
// The live page host (training.ts, freeHostsOk(l.host, ...)) alone can tell: a constant first host would let code press Submit.
scenario("free-mode-redirect-to-gov-host-submit-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("start.test", () => ({ html: SUBMIT_HTML }));
  w.ext.hostOverride = (tab) => (tab.window.document.getElementById("sub") ? "x.gov.in" : undefined);
  script(w, /^submit$/i);
  const id = await withGovFill(() => startOn(w, "start.test", "file the return on start.test"));
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 0, "Submit was not pressed by code: the page host is a gov host that is not in the run's domains");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  assert.ok(await w.human.approveAsk(), "Click Submit? [Yes] is asked");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// Round 5 (M2): a soft purchase phrase ("Upgrade to Pro") guards its own control only; Next on the same page is an ordinary click.
const UPGRADE_HTML = `<!doctype html><html><head><title>Plans</title></head><body><main><h1>Your account</h1>
<button onclick="window.__fixture.log('upgraded', {})">Upgrade to Pro</button><button onclick="window.__fixture.log('next', {})">Next</button></main></body></html>`;
scenario("free-mode-upgrade-banner-does-not-block-next", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("plans1.test", () => ({ html: UPGRADE_HTML }));
  script(w, /^next$/i);
  const id = await startOn(w, "plans1.test", "go next on plans1.test");
  assert.ok(w.browser.events.filter((e) => e.kind === "next").length >= 1, "Next was pressed by code");
  assert.equal(w.browser.events.filter((e) => e.kind === "upgraded").length, 0);
  const open = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, id), isNull(gateEvents.closedAt)));
  assert.equal(open.length, 0, "no gate is open");
});
scenario("free-mode-upgrade-to-pro-itself-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  w.browser.serve("plans2.test", () => ({ html: UPGRADE_HTML }));
  script(w, /^upgrade to pro$/i);
  const id = await startOn(w, "plans2.test", "upgrade on plans2.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "upgraded").length, 0, "Upgrade to Pro was never pressed by code");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// M2: a REPLAY of a saved skill on a government host (R12 = fill) still asks at its Submit. Learned with free mode OFF.
scenario("free-mode-gov-replay-submit-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  w.browser.serve("reg.gov.in", () => ({ html: TWO_PAGE_HTML }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
    const b = v.rows.find((r) => r.role === "button" && /^(next|submit)$/i.test(r.label ?? "") && !did(v, new RegExp(`press ${r.label}`, "i")));
    return b ? { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) } : { op: "DONE", reason: "done" };
  } });
  await withGovFill(async () => {
    const id = await startOn(w, "reg.gov.in", "file the return on reg.gov.in");
    assert.equal((await runById(w, id))?.status, "waiting_human", "learning (free mode OFF) asks at Submit");
    await w.human.yes();
    await w.idle();
    assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 1, "the owner's Yes pressed Submit once");
    await w.human.save("file the return");
    const sub = await savedSubagent(w);
    await setFree(w, true);
    const run = await runSkill(w, sub.id, "file the return on reg.gov.in");
    await w.idle();
    assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 1, "the replay did not press Submit by code");
    assert.equal((await runById(w, run!.id))?.status, "waiting_human", "the replay waits for the owner");
    assert.ok(await w.human.approveAsk(), "Click Submit? [Yes] is asked");
    assert.equal((await autoRows(w, "run.approve_click")).length, 0);
  });
});

// Round 5b (HIGH-1): a long button (over the own-label word cap) that holds an amount is a payment (the cap used to hide the money from the rule).
scenario("free-mode-nested-send-with-amount-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  const html = `<!doctype html><html><head><title>Shop</title></head><body><main><h1>Friends</h1>
<button onclick="window.__fixture.log('clicked', {})">Send ₹500 to Chinnu Kumar for the dinner we had at the Bandra station last night</button></main></body></html>`;
  w.browser.serve("nest.test", () => ({ html }));
  script(w, /^send ₹500/i);
  const id = await startOn(w, "nest.test", "send the money on nest.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, "the nested Send ₹500 was never pressed by code");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// Round 5c: an old portal's <a> with an amount and 4+ words is the submit button: free mode must not click it.
scenario("free-mode-link-send-with-amount-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  await setFree(w, true);
  const html = `<!doctype html><html><head><title>Old portal</title></head><body><main><h1>Friends</h1>
<a href="#" onclick="window.__fixture.log('clicked', {}); return false">Send ₹500 to Chinnu</a></main></body></html>`;
  w.browser.serve("oldp.test", () => ({ html }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
    const b = v.rows.find((r) => r.role === "link"); // the snapshot hides a label that holds an amount: the page has one link
    return b && !v.done.length ? { op: "CLICK", target_id: b.id, reason: "press the link" } : { op: "DONE", reason: "done" };
  } });
  const id = await startOn(w, "oldp.test", "send the money on oldp.test");
  assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, "the Send ₹500 link was never pressed by code");
  assert.equal((await runById(w, id))?.status, "waiting_human", "the run waits for the owner");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// Round 5b (MED-2): learned on a plain "Submit" page (saved SUBMIT step); on replay the live button says "Submit ₹500": code must ask.
scenario("free-mode-replay-live-label-with-amount-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  let label = "Submit";
  const page = () => `<!doctype html><html><head><title>Return</title></head><body><main><h1>Return, step 1</h1><button onclick="nxt()">Next</button></main>
<script>function nxt() { document.body.innerHTML = '<main><h1>Review</h1><button id="sub" onclick="window.__fixture.log(\\'submitted\\', {}); document.body.innerHTML = \\'<main><h1>Return filed</h1><p>Receipt 42.</p><a href=/>Back to home</a><button>Download receipt</button></main>\\'">${label}</button></main>'; }</script></body></html>`;
  w.browser.serve("amt.test", () => ({ html: page() }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
    const b = v.rows.find((r) => r.role === "button" && /^(next|submit)/i.test(r.label ?? "") && !did(v, new RegExp(`press ${r.label}`, "i")));
    return b ? { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) } : { op: "DONE", reason: "done" };
  } });
  alsoStopSite("amt.test"); // D-stop: the learning run asks at Submit (a stop site); setFree(true) below clears it for the replay
  const id = await startOn(w, "amt.test", "file the return on amt.test");
  assert.equal((await runById(w, id))?.status, "waiting_human", "learning (a stop site) asks at Submit");
  await w.human.yes();
  await w.idle();
  await w.human.save("file the return");
  const sub = await savedSubagent(w);
  await setFree(w, true);
  label = "Submit ₹500";
  const submitted = w.browser.events.filter((e) => e.kind === "submitted").length;
  const run = await runSkill(w, sub.id, "file the return on amt.test");
  await w.idle();
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, submitted, "the replay did not press the money button by code");
  assert.ok(!(await cards(w)).some((c) => ((c.data.buttons ?? []) as { action?: { type?: string; runId?: string } }[]).some((b) => b.action?.type === "approve_click" && b.action.runId === run!.id)), "no Click Submit? [Yes] for the replay: it is a pay turn");
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, run!.id), isNull(gateEvents.closedAt)));
  assert.equal(open?.kind, "PAYMENT", "a PAYMENT gate is open");
  assert.ok(await userStepCard(w), "a PAYMENT card (Take control)");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0, "nothing was auto-approved");
  assert.notEqual((await runById(w, run!.id))?.status, "done", "the run did not finish by itself");
});

// Round 4: a snapshot that omits its host must not keep the older host: with no known host free mode asks (fail closed).
scenario("free-mode-snapshot-without-host-submit-still-asks", { invariants: { skip: ["I6"] }, world: NO_ROTATE }, async (w) => {
  w.browser.serve("shop.test", () => ({ html: TWO_PAGE_HTML }));
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" };
    const b = v.rows.find((r) => r.role === "button" && /^(next|submit)$/i.test(r.label ?? "") && !did(v, new RegExp(`press ${r.label}`, "i")));
    return b ? { op: "CLICK", target_id: b.id, reason: `press ${b.label}`.slice(0, 80) } : { op: "DONE", reason: "done" };
  } });
  alsoStopSite("shop.test"); // D-stop: the learning run asks at Submit (a stop site); setFree(true) below clears it for the replay
  const id = await startOn(w, "shop.test", "file the return on shop.test");
  assert.equal((await runById(w, id))?.status, "waiting_human", "learning (a stop site) asks at Submit");
  await w.human.yes();
  await w.idle();
  await w.human.save("file the return");
  const sub = await savedSubagent(w);
  await setFree(w, true);
  const submitted = w.browser.events.filter((e) => e.kind === "submitted").length;
  w.ext.omitHostWhen = (tab) => !!tab.window.document.getElementById("sub"); // the Submit page arrives with no host
  const run = await runSkill(w, sub.id, "file the return on shop.test");
  await w.idle();
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, submitted, "the replay did not press Submit by code (host unknown)");
  assert.equal((await runById(w, run!.id))?.status, "waiting_human", "the replay waits for the owner");
  // Panel spec 3: the learning run's card is closed ("Submitted.", no button), so it can no longer stand for this replay's ask (before,
  // its stale [Yes] did). The replay with no host asks the owner with its own card: the approval card or the your-turn card.
  assert.ok(!!(await w.human.approveAsk()) || (await w.human.cards()).some((c) => c.t === "your_turn"), "the owner is asked to submit");
  assert.equal((await autoRows(w, "run.approve_click")).length, 0);
});

// The switch is one jsonb merge: the user's other settings are kept, and one audit row is written.
scenario("free-mode-save-merges-settings-and-audits", {}, async (w) => {
  await w.db.owner.execute(sql`update users set settings = ${JSON.stringify({ x: 1 })}::jsonb where id = ${w.user.id}`);
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => setFreeMode(tx, w.user.id, false))), true);
  const [u] = await w.db.owner.select({ settings: users.settings }).from(users).where(eq(users.id, w.user.id));
  assert.deepEqual(u?.settings, { x: 1, freeMode: false }, "x is kept next to freeMode");
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => freeMode(tx, w.user.id))), false);
  assert.equal((await audits(w, "settings.free_mode")).filter((r) => /off/.test(r.target ?? "")).length, 1, "one audit row");
  await w.as(() => withUser(appDb(), w.user.id, (tx) => setFreeMode(tx, w.user.id, true)));
  assert.equal((await audits(w, "settings.free_mode")).length, 2);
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
  // Fix allow-loop: the extension caches its allow-list; the rule written mid-run reached it (the run opened the site once, no OPEN loop).
  assert.ok(w.ext.doOpens < 5, `no OPEN loop on the new site (${w.ext.doOpens} OPEN frames)`);
  assert.ok(w.ext.allowFetches >= 2, `the extension read its allow-list again after the rule (${w.ext.allowFetches} reads)`);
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
  assert.ok(await w.human.approveAsk(), "Click Send? [Yes] is asked");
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
