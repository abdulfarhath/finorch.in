/**
 * Part A of docs/plans/speed-and-send.md ("Send on your word", 10 Dec 2026). The owner's WhatsApp test: the explorer answered
 * GATE SUBMIT at the final Send, no control was attached, free mode never pressed it and "send it" got "I don't know which
 * button". Rows: a WhatsApp-like page with an icon-only send arrow; GATE answers get the control; "send it" presses a control
 * the owner's words name; payment, government Submit, OTP and a far-away control stay the owner's.
 * Each row fails without its fix (bench/proofs/send-word-proofs.ts breaks one line per row and requires red).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, auditLog, eq, gateEvents, isNull, rules, sql, withUser, workSessions } from "@orchesh/db";
import { putTaskState } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { approveCheck } from "@/lib/engine/approve";
import { SEND_TERMS } from "@orchesh/shared";
import { lastCard, runById } from "../harness/flows";
import { did, whatsappScript, viewOf, type ExplorerView } from "../harness/explorer-policy";
import { tagOf } from "../harness/model";
import { scenario, benchStopList, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
/** The explorer answers GATE SUBMIT at the final Send (what the owner's run did), instead of clicking the Send control. */
const gateAtSend = (v: ExplorerView) =>
  did(v, /type the message/i) && !did(v, /send/i) ? { op: "GATE", gate: "SUBMIT", reason: "this is the final send" } : whatsappScript()(v);
const wa = (iconSend?: "named" | "unnamed", sendMoved = false) => ({ wa: { rotate: false, newOnTop: false, ...(iconSend ? { iconSend } : {}), sendMoved }, explorer: { wa: gateAtSend } });

// D-stop: free mode no longer decides a Send / Submit (the fixed stop list does). A row that turns free mode ON tests a send with no
// question, so it also runs on the SHIPPED stop list, where whatsapp.test is an ordinary site (harness/scenario.ts shippedStopList).
const setFree = (w: World, on: boolean) => {
  if (on) shippedStopList();
  else benchStopList();
  return w.db.owner.execute(sql`update users set settings = settings || ${JSON.stringify({ freeMode: on })}::jsonb where id = ${w.user.id}`);
};
const autoRows = async (w: World) => (await w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, "run.approve_click")))).filter((r) => r.actor === "code" && /auto \((?:free mode|stop list)\)/.test(r.target ?? ""));
/** A stop site (the bench's whatsapp.test): the field review comes first (values were typed); the owner's "yes" says the values are
 * right (confirm_review, harness/states.ts WAIT_APPROVE), then the SUBMIT gate opens. The card's own button is "I pressed Send". */
const toGate = async (w: World) => {
  if (await lastCard(w, "field_review")) await w.human.say("yes");
  await w.idle();
};
/** The open SUBMIT gate holds a control and the Yes check passes with it (learning with free mode OFF waits for the owner at the field review first). */
const gateTarget = async (w: World) => {
  const run = (await w.allRuns())[0]!;
  const tg = (await runById(w, run.id))!.loopState.training?.gate;
  const [open] = await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, run.id), isNull(gateEvents.closedAt)));
  const check = open ? await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, run.id, open.id))) : undefined;
  return { target: tg?.target, check };
};
const noYes = async (w: World) => assert.equal(await w.human.approveAsk(), undefined, "no Yes card");
const texts = async (w: World) => JSON.stringify(await w.human.cards());

/** A picker that reads the page table it is shown (labels only) and names the control it was told to (a test double for the model). */
const pickRow = (want: (row: { id: number; role: string; label?: string; i: number }, all: { id: number; role: string; label?: string }[]) => boolean) => (req: { text: string }) => {
  const rows = [...tagOf(req.text, "page").matchAll(/^\[(\d+)\] (\w+)(?: "((?:[^"\\]|\\.)*)")?/gm)].map((m, i) => ({ id: Number(m[1]), role: m[2]!, label: m[3], i }));
  const hit = rows.find((r) => want(r, rows));
  return hit ? { target_id: hit.id } : { none_reason: "no control fits" };
};
/** The unnamed arrow: a button with no label (the only one on the page). */
const arrow = pickRow((r) => r.role === "button" && !r.label);

// ── 1. GATE SUBMIT gets the control the page check finds ──────────────────────────────────────────────────────────

scenario("send-word:gate-answer-attaches-the-send-control", { invariants: { skip: ["I6"] }, world: wa() }, async (w) => {
  await w.human.say(WA);
  await w.idle();
  await toGate(w);
  const g = await gateTarget(w);
  assert.equal(g.target?.role, "button", "the gate holds the Send control");
  assert.equal(g.target?.label, "Send");
  assert.equal(w.sent().length, 0, "nothing sent before the owner's go-ahead");
});

for (const kind of ["named", "unnamed"] as const) {
  scenario(`send-word:icon-arrow-${kind}-free-mode-presses-send`, { invariants: { skip: ["I6"] }, world: wa(kind) }, async (w) => {
    await setFree(w, true);
    await w.human.say(WA);
    await w.idle();
    assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "free mode pressed the arrow with no Yes");
    await noYes(w);
    assert.equal((await autoRows(w)).length, 1, "one audit row: actor code, auto (free mode)");
  });
}

scenario("send-word:icon-arrow-free-mode-off-attaches-it-and-waits", { invariants: { skip: ["I6"] }, world: wa("unnamed") }, async (w) => {
  await w.human.say(WA);
  await w.idle();
  await toGate(w);
  assert.equal(w.sent().length, 0, "OFF: not pressed by code");
  const g = await gateTarget(w);
  assert.equal(g.target?.role, "button", "the bare arrow is the control of the gate");
  assert.equal(g.target?.key, "compose-btn", "named by its site key (it has no label)");
});

// ── 2. No control found by code: the owner's words name it (the arrow is in the header, before the box) ───────────

// Free mode ON here: the field review never comes first, so the gate is the first thing the owner meets.
// D-stop: a Send / Submit with no control is a wait only where the run stops (a stop site: the bench's whatsapp.test). On an ordinary
// site the explorer's GATE is no gate (stop.bench.ts stop:gate-answer-on-an-ordinary-site-is-no-gate).
scenario("send-word:no-control-shows-press-it-in-the-tab-never-a-yes", { invariants: { skip: ["I6"] }, world: wa("unnamed", true) }, async (w) => {
  w.model.use({ pick_control: () => ({ none_reason: "not sure" }) });
  await w.human.say(WA);
  await w.idle();
  await toGate(w);
  assert.equal(w.sent().length, 0);
  await noYes(w);
  assert.ok((await texts(w)).includes(SEND_TERMS.pressInTab), "the wait says: press it in the tab");
});

/** The picker answers none at the gate (free mode asks it with the order) and names the arrow when the owner says "send it". */
const laterArrow = () => { let n = 0; return (req: { text: string }) => (++n === 1 ? { none_reason: "not sure yet" } : arrow(req)); };

scenario("send-word:send-it-after-a-gate-with-no-control-presses-it", { invariants: { skip: ["I6"] }, world: wa("unnamed", true) }, async (w) => {
  // D-stop: on a stop site (the bench's whatsapp.test) the gate waits with no control; the AI names the arrow from the owner's words
  // ("send it"), and the card that follows is pressed (panel spec 3: words never press).
  w.model.use({ pick_control: laterArrow() });
  await w.human.say(WA);
  await w.idle();
  await toGate(w);
  assert.equal(w.sent().length, 0, "no control found yet: nothing sent");
  await w.human.say("send it"); // the first pick answers none: nothing is pressed, the gate still waits
  await w.idle();
  assert.equal(w.sent().length, 0, "the picker named nothing: nothing sent");
  const r = await w.human.say("send it");
  await w.idle();
  // Panel spec 3 + 4 (owner, 15 Dec): the words NAME the arrow (a card for it is posted); only the card's own button presses it.
  assert.equal(w.sent().length, 0, "the words never press it");
  assert.ok(await w.human.approveAsk(), "the card for the named arrow is asked");
  await w.human.yes();
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "the owner's words named the arrow and the card's press pressed it");
  assert.ok(!JSON.stringify(r).includes("don't know which button"), "no 'I don't know which button'");
  assert.ok(w.model.log.filter((q) => q.tool === "pick_control").length >= 2, "the AI was asked with the owner's words each time");
});

scenario("send-word:a-far-control-is-refused", { invariants: { skip: ["I6"] }, world: wa("unnamed", true) }, async (w) => {
  // D-stop: on a stop site (the bench's whatsapp.test) the gate waits with no control; the owner's "send it" asks the AI for it.
  // The model names a chat row of the list (the contact, shown by its value tag): not the Send control, not next to the box.
  w.model.use({ pick_control: pickRow((r) => r.role === "button" && !!r.label && /session\.contact|^Amma/.test(r.label)) });
  await w.human.say(WA);
  await w.idle();
  await toGate(w);
  await w.human.say("send it");
  await w.idle();
  assert.equal(w.sent().length, 0, "a control far from the box is never pressed");
  assert.ok((await texts(w)).includes(SEND_TERMS.noButton) || (await texts(w)).includes(SEND_TERMS.pressInTab));
});

scenario("send-word:free-mode-with-no-control-picks-from-the-order", { invariants: { skip: ["I6"] }, world: wa("unnamed", true) }, async (w) => {
  w.model.use({ pick_control: arrow });
  await setFree(w, true);
  await w.human.say(WA);
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "free mode: the order's words named the arrow, pressed at once");
  await noYes(w);
});

// ── 3. What stays the owner's ─────────────────────────────────────────────────────────────────────────────────────

async function startOn(w: World, host: string, goal: string): Promise<string> {
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: host, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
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
const gateOnly = (v: ExplorerView) => (v.noPage ? { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" } : { op: "GATE", gate: "SUBMIT", reason: "the final step" });
// Controls the page-wide gate rules do not open a gate for (a long money label; an icon-only OTP button), next to a filled box:
// the detector says nothing, the explorer answers GATE SUBMIT, the AI names the control. Payment and OTP stay the owner's.
const PAY = `<!doctype html><html><head><title>Vendor</title></head><body><main><h1>Vendor</h1><label>Note <input aria-label="Note" value="march invoice"></label><button onclick="window.__fixture.log('paid', {})">Send ₹500 to the vendor for the march invoice number forty two now please</button></main></body></html>`;
const SUBMIT = `<!doctype html><html><head><title>Return</title></head><body><main><h1>File return</h1><button onclick="window.__fixture.log('submitted', {})">Submit</button></main></body></html>`;
const OTP = `<!doctype html><html><head><title>Verify</title></head><body><main><h1>Verify</h1><label>Note <input aria-label="Note" value="march return"></label><button onclick="window.__fixture.log('verified', {})"><span data-icon="otp"></span></button></main></body></html>`;


// A control the owner's words name but that is not next to the box the run typed in: refused by code (and again by the extension).
const FAR = `<!doctype html><html><head><title>Notes</title></head><body><main><button onclick="window.__fixture.log('clicked', {})">Menu</button><button>Help</button><button>Archive</button><button>Settings</button><button>Profile</button><label>Note <input aria-label="Note" value="hello"></label></main></body></html>`;
for (const free of [true, false]) {
  scenario(`send-word:a-control-far-from-the-box-is-never-pressed-${free ? "free" : "asks"}`, { invariants: { skip: ["I6"] }, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
    await setFree(w, free);
    w.browser.serve("notes.test", () => ({ html: FAR }));
    w.model.use({ explore_act: (req) => gateOnly(viewOf(req)), pick_control: pickRow((r) => r.label === "Menu") });
    const id = await startOn(w, "notes.test", "send the note on notes.test");
    await w.human.say("send it");
    await w.idle();
    assert.equal(w.browser.events.filter((e) => e.kind === "clicked").length, 0, "Menu is five rows from the box: never pressed");
    assert.equal((await runById(w, id))?.status, "waiting_human");
  });
}

scenario("send-word:payment-is-never-pressed-even-if-the-model-names-it", { invariants: { skip: ["I6"] }, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await setFree(w, true);
  w.browser.serve("vendor.test", () => ({ html: PAY }));
  w.model.use({ explore_act: (req) => gateOnly(viewOf(req)), pick_control: pickRow((r) => /₹500/.test(r.label ?? "")) });
  const id = await startOn(w, "vendor.test", "send the money on vendor.test");
  await w.human.say("send it");
  await w.idle();
  assert.ok(w.model.log.some((q) => q.tool === "pick_control"), "the AI was asked and named the money control: code refused it");
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0, "the money control was never pressed");
  assert.equal((await runById(w, id))?.status, "waiting_human");
  assert.equal((await autoRows(w)).length, 0);
});

scenario("send-word:gov-submit-still-asks", { invariants: { skip: ["I6"] }, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await setFree(w, true);
  w.browser.serve("reg.gov.in", () => ({ html: SUBMIT }));
  w.model.use({ explore_act: (req) => gateOnly(viewOf(req)) });
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  process.env.ORCHESH_GOV_AUTOMATION = "fill";
  try { await startOn(w, "reg.gov.in", "file the return on reg.gov.in"); } finally { if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old; }
  assert.equal(w.browser.events.filter((e) => e.kind === "submitted").length, 0, "Submit was not pressed by code on a government portal");
  assert.ok(await w.human.approveAsk(), "Click Submit? [Yes] is asked");
  assert.equal((await autoRows(w)).length, 0);
});

scenario("send-word:otp-gate-answer-stays-the-owners", { invariants: { skip: ["I6"] }, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await setFree(w, true);
  w.browser.serve("otp.test", () => ({ html: OTP }));
  w.model.use({ explore_act: (req) => gateOnly(viewOf(req)), pick_control: pickRow((r) => /^otp$/i.test(r.label ?? "")) });
  const id = await startOn(w, "otp.test", "verify on otp.test");
  await w.human.say("send it");
  await w.idle();
  assert.ok(w.model.log.some((q) => q.tool === "pick_control"), "the AI was asked and named the OTP control: code refused it");
  assert.equal(w.browser.events.filter((e) => e.kind === "verified").length, 0, "the OTP control was never pressed");
  assert.equal((await runById(w, id))?.status, "waiting_human");
});

void isNull; void gateEvents;

// An OTP page on an ordinary host: the owner types the code, the nameless arrow beside it is the OTP's: the explorer CLICKs it, code opens
// no Send for it, free mode never presses it.
const OTP_ARROW = `<!doctype html><html><head><title>Verify</title></head><body><main><h1>Enter the OTP</h1><label>Enter OTP <input aria-label="Enter OTP" value="123456"></label><button data-testid="go" onclick="window.__fixture.log('verified', {})"><svg width="8" height="8"></svg></button></main></body></html>`;
scenario("send-word:an-arrow-on-an-otp-page-is-never-pressed", { invariants: { skip: ["I6"] }, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await setFree(w, true);
  w.browser.serve("bank.test", () => ({ html: OTP_ARROW }));
  w.model.use({ explore_act: (req) => { const v = viewOf(req); if (v.noPage) return { op: "OPEN", url: v.req.text.match(/https:\/\/[a-z.]+\//)?.[0] ?? "", reason: "open the page" }; const b = v.rows.find((r) => r.role === "button"); return b ? { op: "CLICK", target_id: b.id, reason: "go on" } : { op: "GATE", gate: "SUBMIT", reason: "final" }; }, pick_control: arrow });
  const id = await startOn(w, "bank.test", "verify on bank.test");
  await w.human.say("send it");
  await w.idle();
  assert.equal(w.browser.events.filter((e) => e.kind === "verified").length, 0, "the OTP arrow was never pressed");
  assert.equal((await runById(w, id))?.status, "waiting_human");
});
