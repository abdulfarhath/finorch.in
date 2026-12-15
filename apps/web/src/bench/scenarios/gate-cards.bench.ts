/**
 * Panel spec 3 + 4 (owner, 15 Dec 2026): the draft card on a real mail / chat host. The WhatsApp fixture is served at web.whatsapp.com
 * (a send site), so a Send waits for the draft card (To, the full editable body, [Send] [Not now]). Rows: only the card's own Send
 * sends (typed words never do), with the user's edits, exactly once; "Not now" sends nothing; the card updates in place.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rules } from "@orchesh/db";
import { GATE_CARD_TERMS } from "@/lib/engine/gate-cards";
import { lastCard } from "../harness/flows";
import { tick } from "../harness/browser";
import { whatsappScript, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";
import { waPage } from "../../../../simulator/src/fixtures/index";

const SEND_HOST = "web.whatsapp.com";
const WA = "message chinnu saying hi on whatsapp";
const onSendSite = (v: ExplorerView) => (v.noPage ? { op: "OPEN", url: `https://${SEND_HOST}/`, reason: "open whatsapp" } : whatsappScript()(v));
const world = { wa: { rotate: false, newOnTop: false }, explorer: { wa: onSendSite } };

type Draft = { to: string; body: string; state: string; gateId: string; runId: string; pageSig: string; note?: string };

async function toDraft(w: World): Promise<{ draft: Draft; messageId: string }> {
  w.browser.serve(SEND_HOST, () => ({ html: waPage(w.wa) }));
  w.browser.serve("whatsapp.test", () => ({ go: `https://${SEND_HOST}/` })); // the order's WhatsApp opens on the real chat host
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: SEND_HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.say(WA);
  await w.idle();
  if (await lastCard(w, "field_review")) await w.human.say("yes"); // the values are right (the field review), not the send
  await w.idle();
  const card = await w.human.gateCard();
  assert.ok(card, "a card waits for the owner");
  assert.equal(card.kind, "draft", "a Send on a chat app gets the draft card");
  return { draft: card.data.draft as Draft, messageId: card.messageId };
}

/** A press of the draft card's Send (what the renderer sends: a fresh press id and the words in the box): the owner's go-ahead (I6). */
function pressSend(w: World, d: Draft, messageId: string, body = d.body) {
  w.human.goAheads.push(tick());
  return w.human.action({ type: "draft_send", runId: d.runId, gateId: d.gateId, pageSig: d.pageSig, pressId: randomUUID(), body }, w.human.chatId, messageId);
}

/** The draft card of this gate as stored now (the newest card of the run that carries it). */
async function stored(w: World, gateId: string): Promise<{ draft: Draft; buttons?: unknown[]; markdown: string } | undefined> {
  const cards = await w.human.cards();
  const c = [...cards].reverse().find((x) => (x.data.draft as Draft | undefined)?.gateId === gateId);
  return c ? { draft: c.data.draft as Draft, ...(c.data.buttons ? { buttons: c.data.buttons as unknown[] } : {}), markdown: String(c.data.markdown) } : undefined;
}

scenario("draft-card:only-its-send-sends-the-words-shown", { world }, async (w) => {
  const { draft, messageId } = await toDraft(w);
  assert.equal(draft.body, "hi", "the full body is on the card");
  assert.equal(draft.state, "open");
  assert.equal(w.sent().length, 0, "nothing sent before the press");
  for (const words of ["yes", "send it", "go ahead"]) {
    await w.human.say(words);
    await w.idle();
  }
  assert.equal(w.sent().length, 0, "typed words never send it");
  assert.ok((await w.human.cards()).some((c) => c.data.markdown === GATE_CARD_TERMS.pressCard), "the reply says to press the card");
  await pressSend(w, draft, messageId);
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"], "the card's Send sent exactly the words shown");
  const after = await stored(w, draft.gateId);
  assert.equal(after?.draft.state, "done");
  assert.equal(after?.buttons, undefined, "no button is left to press");
  assert.ok(!after!.markdown.includes(draft.to) || !draft.to, "the brain's line names no recipient");
});

scenario("draft-card:a-double-press-sends-once", { world }, async (w) => {
  const { draft, messageId } = await toDraft(w);
  await Promise.all([pressSend(w, draft, messageId), pressSend(w, draft, messageId)]);
  await w.idle();
  await pressSend(w, draft, messageId).catch(() => undefined);
  await w.idle();
  assert.equal(w.sent().length, 1, "sent once");
});

// I1 / I3 check typed words against the ORDER's values: the user's own edit on the card is a value of the user (source "you"), not of the order.
scenario("draft-card:the-users-edits-are-what-is-sent", { invariants: { skip: ["I1", "I3"] }, world }, async (w) => {
  const { draft, messageId } = await toDraft(w);
  await pressSend(w, draft, messageId, "hello from the card");
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hello from the card"], "the edited words were typed again and sent, once");
  const after = await stored(w, draft.gateId);
  assert.equal(after?.draft.body, "hello from the card", "the card shows the words that were sent");
  assert.equal(after?.draft.state, "done");
});

scenario("draft-card:not-now-sends-nothing", { world }, async (w) => {
  const { draft, messageId } = await toDraft(w);
  await w.human.action({ type: "reject_click", runId: draft.runId, gateId: draft.gateId }, w.human.chatId, messageId);
  await w.idle();
  assert.equal(w.sent().length, 0, "nothing sent");
  assert.equal((await stored(w, draft.gateId))?.draft.state, "declined");
  // The old card's Send after "Not now": refused, nothing sent.
  await pressSend(w, draft, messageId).catch(() => undefined);
  await w.idle();
  assert.equal(w.sent().length, 0, "a closed card sends nothing");
});

scenario("draft-card:a-failed-send-says-so-and-keeps-the-draft", { world: { ...world, wa: { ...world.wa, deadSend: true } } }, async (w) => {
  const { draft, messageId } = await toDraft(w);
  await pressSend(w, draft, messageId);
  await w.idle();
  assert.equal(w.sent().length, 0, "the page's Send did nothing");
  const after = await stored(w, draft.gateId);
  assert.notEqual(after?.draft.state, "done", "never \"Sent to …\" without the send check");
  assert.equal(after?.draft.state, "failed", "the card says it was not sent");
  assert.equal(after?.draft.body, "hi", "the draft is kept on the card");
  assert.match(after?.draft.note ?? "", /draft is kept/);
});

// Panel spec 3: the approval card (a stop-list Send on whatsapp.test, the bench's stop site) presses only for its own gate AND page.
scenario("approval-card:a-press-for-another-page-presses-nothing", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await w.human.say(WA);
  await w.idle();
  if (await lastCard(w, "field_review")) await w.human.say("yes");
  await w.idle();
  const card = await w.human.gateCard();
  assert.equal(card?.kind, "approval");
  const a = card!.press as { runId: string; gateId: string; pageSig: string };
  const other = a.pageSig === "0000000000000000" ? "1111111111111111" : "0000000000000000";
  const r = await w.human.action({ type: "approve_click", runId: a.runId, gateId: a.gateId, pageSig: other }, w.human.chatId, card!.messageId);
  await w.idle();
  assert.equal(w.sent().length, 0, "another page's press clicks nothing");
  assert.equal(r.error, GATE_CARD_TERMS.pageChanged);
  // The panel's [Yes] or a typed "yes" is not the card's press either.
  await w.human.say("yes");
  await w.idle();
  assert.equal(w.sent().length, 0, "typed words click nothing");
  await w.human.yes(); // the card's own button, for its own page
  await w.idle();
  assert.deepEqual(w.sent().map((s) => s.text), ["hi"]);
  const done = (await w.human.cards()).filter((c) => (c.data.approval as { gateId?: string } | undefined)?.gateId === a.gateId).at(-1);
  assert.equal((done?.data.approval as { state: string }).state, "done", "the card updates in place");
  assert.equal(done?.data.buttons, undefined);
});
