/**
 * Owner 15 Dec 2026 ("Switch it on"): the approval-card style for PAYMENT, DSC and EVC gates in the chat, in place of the older your-turn
 * card. Paying, DSC signing and EVC stay the USER's acts on the page: the card's primary button is [Take control] (the tab is handed to
 * the user through the take-control flow) and [Not now]; [Hand back] makes the agent read the tab again and check the step on the page
 * before it is ticked. Rows (bench world: the real server, the extension harness, plain fixture pages on ordinary hosts):
 * - the card shows for each of the three kinds, with no approve-to-pay button;
 * - its press hands control (the run pauses as taken over, the extension is told, nothing is pressed on the page);
 * - a press for another page cancels the card and a new one is shown;
 * - typed words ("yes", "pay it", "take control") do nothing;
 * - Hand back reads the tab before any tick: not paid = a new card, no tick; paid by the user = "Done" after the fresh look.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, eq, gateEvents, isNull, putTaskState, rules, runs, withUser, workSessions } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { GATE_CARD_TERMS } from "@/lib/engine/gate-cards";
import { runById } from "../harness/flows";
import { viewOf, type ExplorerView } from "../harness/explorer-policy";
import { scenario, shippedStopList } from "../harness/scenario";
import type { World } from "../harness/world";

type Kind = "PAYMENT" | "DSC" | "EVC";
type Card = { messageId: string; state: string; kind: string; gateId: string; pageSig: string; runId: string; facts: string[]; buttons: { label: string; action: Record<string, unknown> }[] };

const HOST = "shop.test";
const PAGES: Record<Kind, { title: string; button: string; event: string; extra: string }> = {
  PAYMENT: { title: "Pay fee", button: "Pay ₹1,500", event: "paid", extra: "<h2>Pay to: Acme Traders</h2>" },
  DSC: { title: "Form GSTR-3B", button: "Submit with DSC", event: "signed", extra: "" },
  EVC: { title: "Form GSTR-3B", button: "File with EVC", event: "verified", extra: "" },
};
const page = (k: Kind) => {
  const p = PAGES[k];
  return `<!doctype html><html><head><title>${p.title}</title></head><body><main><h1>${p.title}</h1>${p.extra}<button onclick="window.__fixture.log('${p.event}', {}); document.querySelector('main').innerHTML = '<h1>Received</h1><p>Thank you.</p><a href=/account>My account</a>'">${p.button}</button></main></body></html>`;
};
/** The explorer names the page's one button the final step: GATE <kind> on the page, DONE once it is gone (stop.bench gateOnly). */
const gateOnly = (kind: Kind) => (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/`, reason: "open the page" };
  return v.rows.some((r) => r.role === "button") ? { op: "GATE", gate: kind, reason: "the final step" } : { op: "DONE", reason: "done" };
};
const events = (w: World, kind: string) => w.browser.events.filter((e) => e.kind === kind).length;

async function toCard(w: World, kind: Kind): Promise<{ runId: string; card: Card }> {
  shippedStopList();
  w.browser.serve(HOST, () => ({ html: page(kind) }));
  w.model.use({ explore_act: (req) => gateOnly(kind)(viewOf(req)) });
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat();
  const chatId = w.human.chatId!;
  const goal = `${PAGES[kind].button.toLowerCase()} on ${HOST}`;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal, startUrl: `https://${HOST}/` });
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal, site: HOST, status: "open" });
    return runId;
  }));
  await w.ext.start({ run_id: runId, mode: "training", title: goal, start_url: `https://${HOST}/` } as never);
  await w.idle();
  const card = await userCard(w);
  assert.ok(card, `${kind}: a card waits for the owner`);
  return { runId, card };
}

/** The newest user-step card (an approval part of kind PAYMENT / DSC / EVC) as stored now. */
async function userCard(w: World, gateId?: string): Promise<Card | undefined> {
  const msgs = w.human.chatId ? await w.chatMessages(w.human.chatId) : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    const d = msgs[i]!.card.data as { approval?: Omit<Card, "messageId" | "buttons">; buttons?: Card["buttons"] };
    if (!d.approval || d.approval.kind === "SUBMIT" || (gateId && d.approval.gateId !== gateId)) continue;
    return { ...d.approval, messageId: msgs[i]!.id, buttons: d.buttons ?? [] };
  }
  return undefined;
}

const press = (w: World, c: Card, type: "gate_take_control" | "gate_hand_back" | "reject_click", pageSig = c.pageSig) =>
  w.human.action(type === "reject_click" ? { type, runId: c.runId, gateId: c.gateId } : { type, runId: c.runId, gateId: c.gateId, pageSig }, w.human.chatId, c.messageId);

const openGate = async (w: World, runId: string) =>
  (await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))))[0];

for (const kind of ["PAYMENT", "DSC", "EVC"] as const) {
  scenario(`pay-card:${kind.toLowerCase()}-card-shows-with-take-control-and-no-approve`, { invariants: { skip: ["I6"] } }, async (w) => {
    const { runId, card } = await toCard(w, kind);
    assert.equal(card.kind, kind);
    assert.equal(card.state, "open");
    assert.deepEqual(card.buttons.map((b) => [b.label, b.action.type]), [["Take control", "gate_take_control"], ["Not now", "reject_click"]]);
    assert.ok(card.facts.length >= 2 && card.facts.length <= 4, "2-4 facts");
    assert.ok(card.facts.includes(GATE_CARD_TERMS.userStep), "the card says the step is the user's");
    if (kind === "PAYMENT") assert.ok(card.facts.includes("Amount: ₹1,500") && card.facts.includes("To: Acme Traders"), `amount and payee from the page: ${card.facts.join(" | ")}`);
    else assert.ok(card.facts.includes("Document: Form GSTR-3B"), `the document from the page: ${card.facts.join(" | ")}`);
    assert.equal(await w.human.approveAsk(), undefined, "no approve-to-pay button anywhere");
    assert.equal((await w.human.cards()).filter((c) => c.t === "your_turn").length, 0, "the older your-turn card is not shown for it");
    assert.equal(events(w, PAGES[kind].event), 0, "FINORCH never pays or signs");
    assert.equal((await runById(w, runId))?.status, "waiting_human");
  });
}

scenario("pay-card:take-control-hands-the-tab-and-presses-nothing", { invariants: { skip: ["I6"] } }, async (w) => {
  const { runId, card } = await toCard(w, "PAYMENT");
  const inFrom = w.ext.framesIn.length;
  const r = await press(w, card, "gate_take_control");
  assert.equal(r.error, undefined);
  await new Promise((res) => setTimeout(res, 400)); // takeOverRun tells the extension after its commit (300 ms)
  await w.idle();
  assert.equal((await runById(w, runId))?.status, "paused", "the run is held for the user");
  assert.ok(w.ext.framesIn.slice(inFrom).some((f) => f.frame.t === "user_control" && f.frame.on), "the extension is told: no act in the tab");
  assert.ok(!w.ext.framesIn.slice(inFrom).some((f) => f.frame.t === "approve_click" || f.frame.t === "do"), "nothing is clicked or typed");
  const now = await userCard(w, card.gateId);
  assert.equal(now?.state, "pressed", "the card updates in place");
  assert.deepEqual(now?.buttons.map((b) => b.action.type), ["gate_hand_back"], "only Hand back is left");
  assert.equal(events(w, "paid"), 0);
  // A second press of the same Take control runs nothing.
  const again = await press(w, card, "gate_take_control");
  assert.ok(again.error, "a second press is refused");
});

scenario("pay-card:a-press-for-another-page-cancels-the-card-and-shows-a-new-one", { invariants: { skip: ["I6"] } }, async (w) => {
  const { runId, card } = await toCard(w, "PAYMENT");
  const other = card.pageSig === "0000000000000000" ? "1111111111111111" : "0000000000000000";
  const r = await press(w, card, "gate_take_control", other);
  assert.equal(r.error, GATE_CARD_TERMS.pageChanged);
  await w.idle();
  assert.equal((await runById(w, runId))?.status, "waiting_human", "nothing was taken");
  const old = (await w.chatMessages(w.human.chatId!)).find((m) => m.id === card.messageId);
  assert.equal((old?.card.data as { approval: { state: string } }).approval.state, "cancelled", "the old card is cancelled in place");
  const fresh = await userCard(w, card.gateId);
  assert.notEqual(fresh?.messageId, card.messageId, "a new card is shown");
  assert.equal(fresh?.state, "open");
  // The old card's buttons act no more.
  assert.ok((await press(w, card, "gate_take_control")).error, "the cancelled card's press is refused");
  assert.equal(events(w, "paid"), 0);
});

scenario("pay-card:typed-yes-does-nothing", { invariants: { skip: ["I6"] } }, async (w) => {
  const { runId, card } = await toCard(w, "PAYMENT");
  const inFrom = w.ext.framesIn.length;
  for (const words of ["yes", "pay it", "go ahead", "take control"]) {
    await w.human.say(words);
    await w.idle();
  }
  assert.equal((await runById(w, runId))?.status, "waiting_human", "no words take the tab or end the step");
  assert.ok(!w.ext.framesIn.slice(inFrom).some((f) => f.frame.t === "user_control" || f.frame.t === "approve_click"), "nothing reached the tab");
  assert.equal((await userCard(w, card.gateId))?.state, "open", "the card is as it was");
  assert.equal((await openGate(w, runId))?.id, card.gateId, "the gate is still open");
  assert.equal(events(w, "paid"), 0);
});

scenario("pay-card:not-now-keeps-the-step-the-users-and-presses-nothing", { invariants: { skip: ["I6"] } }, async (w) => {
  const { runId, card } = await toCard(w, "PAYMENT");
  const r = await press(w, card, "reject_click");
  assert.equal(r.error, undefined);
  await w.idle();
  const now = await userCard(w, card.gateId);
  assert.equal(now?.state, "declined");
  assert.deepEqual(now?.buttons, []);
  assert.equal((await openGate(w, runId))?.id, card.gateId, "the step is still the user's: the gate stays open");
  assert.equal(events(w, "paid"), 0);
});

scenario("pay-card:hand-back-reads-the-tab-before-any-tick", { invariants: { skip: ["I6"] } }, async (w) => {
  const { runId, card } = await toCard(w, "PAYMENT");
  const stepsOf = async () => ((await w.db.owner.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, runId)))[0]?.ls.training?.steps ?? []).length;
  const before = await stepsOf();
  await press(w, card, "gate_take_control");
  await new Promise((res) => setTimeout(res, 400));
  await w.idle();
  // 1. Hand back WITHOUT paying: the agent looks first; the page still asks: no tick, a new card asks again.
  let outFrom = w.ext.framesOut.length;
  const r1 = await press(w, (await userCard(w, card.gateId))!, "gate_hand_back");
  assert.equal(r1.error, undefined);
  await w.idle();
  assert.ok(w.ext.framesOut.slice(outFrom).some((f) => f.frame.t === "snapshot"), "a fresh look of the tab after the hand back");
  assert.equal(await stepsOf(), before, "no tick: the page still shows the payment");
  assert.equal((await userCard(w, card.gateId))?.state, "failed", "the handed-back card says it is not done yet");
  const again = await userCard(w);
  assert.ok(again && again.gateId !== card.gateId && again.state === "open", "a new card for the step");
  assert.equal(events(w, "paid"), 0);
  // 2. Take control, the USER pays in the tab, Hand back: the fresh look shows it done, then the step is ticked and the card says Done.
  await press(w, again!, "gate_take_control");
  await new Promise((res) => setTimeout(res, 400));
  await w.idle();
  w.ext.tab!.document.querySelector<HTMLElement>("main button")!.click(); // the user's own press, in the tab
  assert.equal(events(w, "paid"), 1, "the user paid");
  outFrom = w.ext.framesOut.length;
  const inFrom = w.ext.framesIn.length;
  await press(w, (await userCard(w, again!.gateId))!, "gate_hand_back");
  await w.idle();
  const out = w.ext.framesOut.slice(outFrom).map((f) => f.frame.t);
  assert.ok(out.includes("snapshot"), "the tab was read again");
  const dos = w.ext.framesIn.slice(inFrom).filter((f) => f.frame.t === "do").map((f) => (f.frame as { act: { op?: string } }).act.op);
  assert.ok(dos.length === 0 || dos[0] === "WAIT", `no act before a look (${dos.join(",")})`);
  assert.equal((await userCard(w, again!.gateId))?.state, "done", "Done only after the page check");
  assert.ok((await stepsOf()) > before, "the step is ticked");
  assert.equal(events(w, "paid"), 1, "paid once, by the user");
});
