/**
 * Panel feature 1 (owner spec, 15 Dec 2026): a reply chip NEVER confirms a final submit, a payment or a DSC / EVC sign.
 * handleUserEvent with fake effects, a fake lock and a fake brain (no DB, no model), as handle.test.ts.
 *
 * What the code did before this change (verified): a chip tap went to the server as a `say` action, then as plain typed
 * words. At an open approve card (a final SUBMIT on a stop site) typed words that name the act ("submit it", "click
 * send"), the "/yes" command and a brain pick of `approve` ("yes") all clicked it. So a chip "Submit it" or "Yes" would
 * have approved the step. Now chip words never approve. Typed words keep the owner's D-stop rule (DECISIONS_LOG
 * D-stop (3)); payments, DSC and EVC were never approvable by any words and still are not (tests below).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { chipIntents, replyChips } from "./chip-words";
import { handleUserEvent, type Effects, type HandleDeps, type UserEvent } from "./handle";
import type { Intent, IntentName } from "./intent";
import { deriveState, type ControllerFacts } from "./state";
import { allowedIntents } from "./table";
import { GATE_CARD_TERMS } from "../engine/gate-cards";

type Call = [string, ...unknown[]];

/** Every effect records its call and answers ok. */
function fakeEffects(calls: Call[]): Effects {
  return new Proxy({}, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      calls.push([name, ...args]);
      return name === "abortCurrentStep" ? true : { ok: true };
    },
  }) as Effects;
}

type World = { calls: Call[]; offered: IntentName[][]; replies: { text: string; chips?: string[] }[]; deps: HandleDeps };

/** `brain`: what the fake model picks; `obey`: false = it ignores the allowed list (a model that breaks the enum). */
function world(f: ControllerFacts, brain: (text: string) => Intent, o: { obey?: boolean; chips?: string[] } = {}): World {
  const w: World = { calls: [], offered: [], replies: [], deps: undefined as unknown as HandleDeps };
  const effects = fakeEffects(w.calls);
  const seen = new Set<string>();
  w.deps = {
    facts: async () => f,
    engineLive: () => true,
    brainOn: true,
    classify: async (_c, text, view) => {
      w.offered.push(view.allowed);
      const intent = brain(text);
      if (o.obey !== false && !view.allowed.includes(intent.intent)) return { intent: { intent: "question" }, reply: "I can help with that." };
      return { intent, reply: `brain: ${intent.intent}`, ...(o.chips ? { chips: o.chips } : {}) };
    },
    appendUser: async () => {},
    reply: async (_c, text, _b, chips) => { w.replies.push({ text, ...(chips ? { chips } : {}) }); },
    transaction: async (_chat, fn) => fn({ facts: f, claim: async (id) => (seen.has(id) ? false : (seen.add(id), true)), effects }),
  };
  return w;
}

let seq = 0;
const typed = (text: string): UserEvent => ({ via: "words", id: `m-${++seq}`, text });
const chip = (text: string): UserEvent => ({ via: "words", id: `c-${++seq}`, text, chip: true });
const R = (openGate: { id: string; kind: string } | undefined, more: Partial<NonNullable<ControllerFacts["run"]>> = {}): ControllerFacts =>
  ({ run: { id: "run-1", mode: "training", status: "waiting_human", ...(openGate ? { openGate } : {}), ...more }, parkedRunId: null });

const APPROVE = R({ id: "g-submit", kind: "SUBMIT" }, { phase: "gate" });
const STOP_WAITS: [string, ControllerFacts][] = [
  ["payment", R({ id: "g-pay", kind: "PAYMENT" })],
  ["dsc", R({ id: "g-dsc", kind: "DSC" })],
  ["evc", R({ id: "g-evc", kind: "EVC" })],
];
const yesBrain = (): Intent => ({ intent: "approve" });
const doneBrain = (): Intent => ({ intent: "confirm_done" });

test("a chip at the approve card never clicks it: not by the verb rule, not as a / command, not by the brain", async () => {
  for (const text of ["Submit it", "click send", "Yes", "/yes", "send it", "file it now"]) {
    const w = world(APPROVE, yesBrain);
    await handleUserEvent("chat-1", chip(text), w.deps);
    assert.ok(!w.calls.some((c) => c[0] === "approveClick"), `${text}: nothing clicked`);
    assert.ok(w.offered.every((a) => !a.includes("approve")), `${text}: approve is not offered for chip words`);
  }
});

test("a model that breaks the enum and picks approve for chip words runs nothing", async () => {
  const w = world(APPROVE, yesBrain, { obey: false });
  const h = await handleUserEvent("chat-1", chip("Yes"), w.deps);
  assert.deepEqual(w.calls, []);
  assert.equal(h.ok, false);
});

test("the same words typed: panel spec 3 (only the card's own button approves), typed \"submit it\" clicks nothing", async () => {
  const w = world(APPROVE, () => ({ intent: "question" }));
  await handleUserEvent("chat-1", typed("submit it"), w.deps);
  assert.ok(!w.calls.some((c) => c[0] === "approveClick"), "typed words never approve");
});

test("payment, DSC and EVC: no words approve them, typed or chip; a chip does not even close the wait", async () => {
  for (const [name, f] of STOP_WAITS) {
    assert.ok(!allowedIntents(deriveState(f)).includes("approve"), `${name}: approve is never allowed (the user does it on the page)`);
    for (const text of ["yes", "/yes", "pay it", "submit it", "sign it", "go ahead"]) {
      const t = world(f, yesBrain, { obey: false });
      await handleUserEvent("chat-1", typed(text), t.deps);
      assert.ok(!t.calls.some((c) => c[0] === "approveClick"), `${name} typed ${text}`);
      const c = world(f, doneBrain, { obey: false });
      await handleUserEvent("chat-1", chip(text), c.deps);
      assert.deepEqual(c.calls, [], `${name} chip ${text}: nothing runs`);
      assert.ok(c.offered.every((a) => !a.includes("approve") && !a.includes("confirm_done")), `${name}: chip words may not say it is done`);
    }
  }
});

test("chipIntents: without approve; without done at a stop-list or secret wait; else as allowed", () => {
  const all: IntentName[] = ["approve", "decline", "confirm_done", "stop", "question"];
  assert.deepEqual(chipIntents({ gateKind: "SUBMIT", wait: "approve" }, all), ["decline", "stop", "question"]);
  assert.deepEqual(chipIntents({ gateKind: "PAYMENT", wait: "manual" }, all), ["decline", "stop", "question"]);
  assert.deepEqual(chipIntents({ gateKind: null, wait: "stuck" }, all), ["decline", "confirm_done", "stop", "question"]);
  assert.deepEqual(chipIntents({ gateKind: null, wait: null }, ["answer", "question"]), ["answer", "question"]);
});

test("a chip answer goes on as the user's words (an answer to the open question)", async () => {
  const f = R(undefined, { phase: "ask" });
  const w = world(f, () => ({ intent: "answer" }));
  await handleUserEvent("chat-1", chip("Chinnu Work"), w.deps);
  assert.deepEqual(w.calls.map((c) => c[0]), ["answer"]);
});

test("reply chips: the brain's, checked, with its own words only; none at a stop-list wait or with buttons", async () => {
  const idle: ControllerFacts = { run: null, parkedRunId: null };
  const w = world(idle, () => ({ intent: "question" }), { chips: ["WhatsApp", "Telegram", "Pay now", "x".repeat(30)] });
  await handleUserEvent("chat-1", typed("which app should I use?"), w.deps);
  assert.deepEqual(w.replies, [{ text: "brain: question", chips: ["WhatsApp", "Telegram"] }]);
  const a = world(APPROVE, () => ({ intent: "question" }), { chips: ["Not now"] });
  await handleUserEvent("chat-1", typed("what will it send?"), a.deps);
  assert.equal(a.replies.length, 1);
  assert.equal(a.replies[0]!.chips, undefined, "no chips while the approve card is open");
  assert.deepEqual(replyChips(["Yes"], { ok: true, state: { gateKind: null, wait: null }, buttons: [{}] }), [], "a reply with buttons");
  assert.deepEqual(replyChips(["Yes"], { ok: false, state: { gateKind: null, wait: null } }), [], "an act that failed");
  assert.deepEqual(replyChips(["Yes", "No"], { ok: true, state: { gateKind: null, wait: "answer" } }), ["Yes", "No"]);
});

test("owner 15 Dec: a typed yes at a PAYMENT / DSC / EVC card acts on nothing; an approve that gets through says to press the card", async () => {
  for (const [name, f] of STOP_WAITS) {
    for (const obey of [true, false]) {
      for (const text of ["yes", "/yes", "pay it", "go ahead", "take control"]) {
        const w = world(f, yesBrain, { obey });
        await handleUserEvent("chat-1", typed(text), w.deps);
        assert.deepEqual(w.calls, [], `${name} ${text}: no effect runs (no take over, no approve, no close)`);
        if ((!obey && (text === "yes" || text === "go ahead")) || text === "/yes") assert.equal(w.replies.at(-1)?.text, GATE_CARD_TERMS.pressUserStep, `${name} ${text}: the reply points to the card`);
      }
    }
    const c = world(f, yesBrain, { obey: false });
    await handleUserEvent("chat-1", chip("Yes"), c.deps);
    assert.deepEqual(c.calls, [], `${name}: a chip acts on nothing`);
  }
});
