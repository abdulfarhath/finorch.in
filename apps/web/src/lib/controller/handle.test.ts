// CORE2-2 (SPEC-5 §6, I8; D-core2-2a): handleUserEvent with FAKE effects and a FAKE brain (no DB, no model). The
// owner's own phrases: the fake brain plays the model (it picks an intent from the list it is offered: the phrase ->
// intent map lives in this test only, never in shipped code). Checks: the right existing effect runs, exactly one
// reply per message, no canned refusal, the brain is never offered a disallowed intent, and a disallowed pick runs nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL_TERMS } from "@orchesh/shared";
import { looksLikeSecretReply, SECRET_IN_CHAT, SECRET_NOT_KEPT } from "../brain/context";
import { handleUserEvent, panelIntent, slashIntent, type EffectOut, type Effects, type HandleDeps, type UserEvent } from "./handle";
import type { Intent, IntentName } from "./intent";
import { deriveState, type ControllerFacts } from "./state";
import { allowedIntents } from "./table";

type Call = [string, ...unknown[]];

/** Every effect records its call and answers ok (or what `over` gives). */
function fakeEffects(calls: Call[], over: Partial<Record<keyof Effects, unknown>> = {}): Effects {
  return new Proxy({} as Effects, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (name in over) return over[name as keyof Effects];
      return name === "abortCurrentStep" ? true : ({ ok: true } satisfies EffectOut);
    },
  });
}

type World = { calls: Call[]; replies: string[]; users: string[]; offered: IntentName[][]; deps: HandleDeps };

/**
 * One chat. `brain`: what the fake model picks for a phrase (null: no answer). The fake respects the tool enum like a
 * real forced tool call would, except when `ignoreEnum` (a broken model).
 */
function world(f: ControllerFacts, brain: (text: string) => Intent | null, o: { brainOn?: boolean; over?: Partial<Record<keyof Effects, unknown>>; ignoreEnum?: boolean } = {}): World {
  const w: World = { calls: [], replies: [], users: [], offered: [], deps: undefined as unknown as HandleDeps };
  w.deps = {
    facts: async () => f,
    brainOn: o.brainOn ?? true,
    classify: async (_chat, text, view) => {
      w.offered.push(view.allowed);
      w.users.push(text);
      const intent = brain(text);
      if (!intent) return null;
      if (!o.ignoreEnum && !view.allowed.includes(intent.intent)) return { intent: { intent: "question" }, reply: "I can help with that." };
      return { intent, reply: `brain: ${intent.intent}` };
    },
    appendUser: async (_c, t) => { w.users.push(t); },
    reply: async (_c, t) => { w.replies.push(t); },
    effects: fakeEffects(w.calls, o.over),
  };
  return w;
}

/** The owner's phrases as the model would read them (test-only stand-in for the real model). */
const OWNER: Record<string, Intent> = {
  "its done": { intent: "confirm_done" },
  "ok sorted": { intent: "confirm_done" },
  "I pressed Send": { intent: "confirm_done" },
  "type it again": { intent: "retry_step" },
  "stop that": { intent: "stop" },
  "first check my email": { intent: "side_task", order: "check my email" },
  "play husn song on youtube": { intent: "new_order", order: "play husn song on youtube" },
  "yes": { intent: "approve" },
  "no, change the message to hello": { intent: "decline", instead: "change the message to hello" },
  "search for chinnu first": { intent: "steer", hint: "search for chinnu first" },
  "always search before you open a chat": { intent: "rule", rule: "always search before you open a chat" },
  "what are you doing?": { intent: "question" },
};
const ownerBrain = (t: string) => OWNER[t] ?? null;

type RunF = NonNullable<ControllerFacts["run"]>;
const R = (r: Partial<RunF> & Pick<RunF, "status">): ControllerFacts => ({ run: { id: "run-1", mode: "training", ...r }, parkedRunId: null });
const SAMPLES: Record<string, ControllerFacts> = {
  idle: { run: null, parkedRunId: null },
  starting: R({ status: "queued" }),
  running: R({ status: "running", phase: "explore" }),
  waitAnswer: R({ status: "waiting_human", phase: "ask" }),
  waitLogin: R({ status: "waiting_human", openGate: { id: "g-login", kind: "LOGIN" } }),
  waitCode: R({ status: "waiting_human", openGate: { id: "g-otp", kind: "OTP" } }),
  waitManual: R({ status: "waiting_human", openGate: { id: "g-pay", kind: "PAYMENT" } }),
  waitStuck: R({ status: "waiting_human", phase: "stuck" }),
  waitApprove: R({ status: "waiting_human", phase: "gate", openGate: { id: "g-submit", kind: "SUBMIT" } }),
  review: R({ status: "ready_to_submit", phase: "review" }),
  needsRepair: R({ status: "needs_repair", mode: "replay" }),
  parked: R({ status: "paused", pauseReason: "user" }),
  done: R({ status: "done" }),
  failed: R({ status: "failed" }),
};

const say = (text: string): UserEvent => ({ via: "words", text });
/** The R2 guard takes this message (a secret-like wait and 1-2 unknown words): no model call. */
const guarded = (at: keyof typeof SAMPLES, phrase: string) => {
  const s = deriveState(SAMPLES[at]!);
  return ["LOGIN", "OTP", "CAPTCHA", "AADHAAR", "EVC", "DSC", "PAYMENT"].includes(s.gateKind ?? "") && looksLikeSecretReply(phrase);
};
const names = (calls: Call[]) => calls.map((c) => c[0]);
const CANNED = [/did not pass your words on/i, /is still working, so/i, /Run not found/i, /Another run is still open/i];

// ── the owner's phrases → the right existing effect ──

const CASES: { phrase: string; at: keyof typeof SAMPLES; calls: Call[]; over?: Partial<Record<keyof Effects, unknown>> }[] = [
  { phrase: "its done", at: "waitStuck", calls: [["humanDone", "run-1"]] },
  { phrase: "its done", at: "waitManual", calls: [["checkPost", "run-1", "wait"]] },
  { phrase: "its done", at: "running", calls: [["checkPost", "run-1", "step"]] },
  { phrase: "its done", at: "parked", calls: [["controlRun", "run-1", "resume"], ["checkPost", "run-1", "step"]] },
  { phrase: "ok sorted", at: "waitLogin", calls: [["checkPost", "run-1", "wait"]] },
  { phrase: "ok sorted", at: "waitCode", calls: [["checkPost", "run-1", "wait"]] },
  { phrase: "ok sorted", at: "waitStuck", calls: [["humanDone", "run-1"], ["checkPost", "run-1", "wait"]], over: { humanDone: null } },
  { phrase: "I pressed Send", at: "review", calls: [["userSubmitted", "run-1"]] },
  { phrase: "I pressed Send", at: "waitApprove", calls: [["userSubmitted", "run-1"], ["checkPost", "run-1", "wait"]], over: { userSubmitted: null } },
  { phrase: "I pressed Send", at: "done", calls: [["summary", "run-1"]] },
  { phrase: "I pressed Send", at: "failed", calls: [["summary", "run-1"]] },
  { phrase: "type it again", at: "running", calls: [["abortCurrentStep", "run-1"], ["redoStep", "run-1"]] },
  { phrase: "type it again", at: "waitApprove", calls: [["abortCurrentStep", "run-1"], ["redoStep", "run-1"]] },
  { phrase: "type it again", at: "waitLogin", calls: [["fillLogin", "run-1"]] },
  { phrase: "type it again", at: "failed", calls: [["runAgain", "chat-1", "run-1"]] },
  { phrase: "type it again", at: "needsRepair", calls: [["heal", "run-1", undefined]] },
  { phrase: "stop that", at: "running", calls: [["controlRun", "run-1", "stop"]] },
  { phrase: "stop that", at: "waitApprove", calls: [["controlRun", "run-1", "stop"]] },
  { phrase: "first check my email", at: "running", calls: [["parkRun", "chat-1", "run-1"], ["start", "chat-1", "check my email"]] },
  { phrase: "first check my email", at: "waitApprove", calls: [["parkRun", "chat-1", "run-1"], ["start", "chat-1", "check my email"]] },
  { phrase: "play husn song on youtube", at: "running", calls: [["newChat", "play husn song on youtube"]] },
  { phrase: "play husn song on youtube", at: "waitLogin", calls: [["newChat", "play husn song on youtube"]] },
  { phrase: "play husn song on youtube", at: "idle", calls: [["start", "chat-1", "play husn song on youtube"]] },
  { phrase: "play husn song on youtube", at: "done", calls: [["start", "chat-1", "play husn song on youtube"]] },
  { phrase: "yes", at: "waitApprove", calls: [["approveClick", "run-1", "g-submit"]] },
  { phrase: "no, change the message to hello", at: "waitApprove", calls: [["declineSubmit", "run-1", "change the message to hello"]] },
  { phrase: "search for chinnu first", at: "running", calls: [["steerRun", "run-1", "search for chinnu first"]] },
  { phrase: "search for chinnu first", at: "waitLogin", calls: [["steerRun", "run-1", "search for chinnu first"]] },
  { phrase: "search for chinnu first", at: "needsRepair", calls: [["heal", "run-1", "search for chinnu first"]] },
  { phrase: "always search before you open a chat", at: "waitApprove", calls: [["keepRule", "chat-1", "always search before you open a chat"]] },
  { phrase: "what are you doing?", at: "running", calls: [] },
];

for (const c of CASES) {
  test(`owner: "${c.phrase}" at ${c.at} -> ${c.calls.map((x) => x[0]).join(" + ") || "words only"}`, async () => {
    const w = world(SAMPLES[c.at]!, ownerBrain, c.over ? { over: c.over } : {});
    const h = await handleUserEvent("chat-1", say(c.phrase), w.deps);
    assert.deepEqual(w.calls, c.calls);
    assert.equal(h.intent?.intent, OWNER[c.phrase]!.intent);
    assert.equal(w.replies.length, 1, "exactly one reply");
    if (guarded(c.at, c.phrase)) assert.equal(w.offered.length, 0, "R2 guard: no model call, the page check decides");
    else assert.equal(w.replies[0], `brain: ${OWNER[c.phrase]!.intent}`, "the brain's words, after the action worked");
  });
}

test("the brain is never offered a disallowed intent; a model that ignores the list runs nothing (every sample x phrase)", async () => {
  for (const [at, f] of Object.entries(SAMPLES)) {
    const allowed = allowedIntents(deriveState(f));
    for (const phrase of Object.keys(OWNER)) {
      const w = world(f, ownerBrain, { ignoreEnum: true });
      const h = await handleUserEvent("chat-1", say(phrase), w.deps);
      if (guarded(at as keyof typeof SAMPLES, phrase)) {
        assert.deepEqual(w.offered, [], `${at} "${phrase}": guarded, no model call`);
        assert.ok(w.calls.every((c) => c[0] === "checkPost" || c[0] === "stepByYou" || c[0] === "humanDone"), "only a page check");
        assert.equal(w.replies.length, 1);
        continue;
      }
      assert.deepEqual(w.offered, [allowed], `${at}: the offered list is allowedIntents`);
      assert.ok(w.offered[0]!.every((i) => allowed.includes(i)));
      const want = OWNER[phrase]!.intent;
      if (!allowed.includes(want)) {
        assert.deepEqual(w.calls, [], `${at} "${phrase}": nothing runs`);
        assert.equal(h.ok, false);
        assert.match(w.replies[0]!, /^I cannot do that now\. You can /);
      }
      assert.equal(w.replies.length, 1, `${at} "${phrase}": one reply`);
      for (const re of CANNED) assert.doesNotMatch(w.replies[0]!, re);
    }
  }
});

test("approve is offered only at the approve wait: \"yes\" elsewhere is never a click", async () => {
  for (const [at, f] of Object.entries(SAMPLES)) {
    const w = world(f, ownerBrain);
    await handleUserEvent("chat-1", say("yes"), w.deps);
    const offered = w.offered[0]!;
    assert.equal(offered.includes("approve"), at === "waitApprove" || at === "review", at);
    if (!offered.includes("approve")) assert.ok(!names(w.calls).includes("approveClick"), at);
  }
});

test("[Yes] button, side panel and the word yes / done give the same transition", async () => {
  const f = SAMPLES.waitApprove!;
  const runs = async (ev: UserEvent) => {
    const w = world(f, ownerBrain);
    await handleUserEvent("chat-1", ev, w.deps);
    return w;
  };
  const yesWords = await runs(say("yes"));
  const yesButton = await runs({ via: "button", intent: { intent: "approve" } });
  assert.deepEqual(yesButton.calls, yesWords.calls);
  assert.deepEqual(yesButton.replies, [], "a button gets its status line back, no chat card");
  const doneWords = await runs(say("I pressed Send"));
  const panel = await runs({ via: "panel", frame: { t: "continue" } });
  assert.deepEqual(panel.calls, doneWords.calls);
  const stopPanel = await runs({ via: "panel", frame: { t: "control", action: "stop" } });
  const stopWords = await runs(say("stop that"));
  assert.deepEqual(stopPanel.calls, stopWords.calls);
});

test("a button result returns the status line; a bad button and take_over / skip frames run nothing", async () => {
  const w = world(SAMPLES.running!, ownerBrain);
  const h = await handleUserEvent("chat-1", { via: "button", intent: { intent: "pause" } }, w.deps);
  assert.equal(h.reply, CONTROL_TERMS.done.pause);
  assert.deepEqual(w.calls, [["controlRun", "run-1", "pause"]]);
  const bad = world(SAMPLES.running!, ownerBrain);
  const b = await handleUserEvent("chat-1", { via: "button", intent: { intent: "click_anything" } }, bad.deps);
  assert.equal(b.ok, false);
  assert.deepEqual(bad.calls, []);
  for (const action of ["take_over", "skip"] as const) {
    assert.equal(panelIntent({ t: "control", action }), null);
    const p = world(SAMPLES.running!, ownerBrain);
    const r = await handleUserEvent("chat-1", { via: "panel", frame: { t: "control", action } }, p.deps);
    assert.deepEqual(p.calls, []);
    assert.equal(r.reply, "");
  }
});

test("resume: a parked side task is unparked (J7); a user pause resumes in place", async () => {
  const side = world({ run: { id: "run-2", mode: "training", status: "done" }, parkedRunId: "run-1" }, () => ({ intent: "resume" }));
  await handleUserEvent("chat-1", say("go back to it"), side.deps);
  assert.deepEqual(side.calls, [["unparkRun", "chat-1", "run-1"]]);
  const mine = world(SAMPLES.parked!, () => ({ intent: "resume" }));
  await handleUserEvent("chat-1", say("go on"), mine.deps);
  assert.deepEqual(mine.calls, [["controlRun", "run-1", "resume"]]);
});

test("with a parked run already, a side task starts in a new chat (one parked run per chat, never blocks)", async () => {
  const w = world({ run: { id: "run-2", mode: "training", status: "running" }, parkedRunId: "run-1" }, ownerBrain);
  await handleUserEvent("chat-1", say("first check my email"), w.deps);
  assert.deepEqual(w.calls, [["newChat", "check my email"]]);
});

test("the reply is written after the result: a failed effect never shows the brain's promise", async () => {
  const w = world(SAMPLES.waitApprove!, ownerBrain, { over: { approveClick: { ok: false } } });
  const h = await handleUserEvent("chat-1", say("yes"), w.deps);
  assert.equal(h.ok, false);
  assert.deepEqual(w.replies, [CONTROL_TERMS.failed]);
  const said = world(SAMPLES.running!, ownerBrain, { over: { newChat: { ok: true, say: "I started it in chat 2." } } });
  await handleUserEvent("chat-1", say("play husn song on youtube"), said.deps);
  assert.deepEqual(said.replies, ["I started it in chat 2."], "a code fact replaces the brain's words");
  const failSaid = world(SAMPLES.running!, ownerBrain, { over: { parkRun: { ok: false, say: "This task cannot wait now." } } });
  await handleUserEvent("chat-1", say("first check my email"), failSaid.deps);
  assert.deepEqual(names(failSaid.calls), ["parkRun"], "no start after a failed park");
  assert.deepEqual(failSaid.replies, ["This task cannot wait now."]);
});

test("no model answer: one honest line, nothing runs", async () => {
  const w = world(SAMPLES.running!, () => null);
  const h = await handleUserEvent("chat-1", say("its done"), w.deps);
  assert.deepEqual(w.calls, []);
  assert.deepEqual(w.replies, [CONTROL_TERMS.noThink]);
  assert.equal(h.ok, false);
});

test("R2: a short secret-like reply at a login / OTP / payment wait is not kept, not sent to the model; code checks the page", async () => {
  for (const at of ["waitLogin", "waitCode", "waitManual"] as const) {
    // The page still shows the step: the honest line, and the words reach no effect.
    const w = world(SAMPLES[at]!, ownerBrain, { over: { checkPost: { ok: false, say: "The login is still on the page." } } });
    await handleUserEvent("chat-1", say("sunshine2"), w.deps);
    assert.deepEqual(w.offered, [], `${at}: no model call`);
    assert.deepEqual(w.users, [SECRET_NOT_KEPT]);
    assert.deepEqual(w.replies, [SECRET_IN_CHAT]);
    assert.deepEqual(w.calls, [["checkPost", "run-1", "wait"]], "only the page check runs; it gets no words");
  }
  // "ok sorted" at the login: the same guard (two unknown words), and the page check passes: the run goes on.
  const ok = world(SAMPLES.waitLogin!, ownerBrain);
  await handleUserEvent("chat-1", say("ok sorted"), ok.deps);
  assert.deepEqual(ok.offered, []);
  assert.deepEqual(ok.calls, [["checkPost", "run-1", "wait"]]);
  assert.deepEqual(ok.replies, [CONTROL_TERMS.done.check_wait]);
  // A known command word goes to the brain as usual.
  const stop = world(SAMPLES.waitLogin!, ownerBrain);
  await handleUserEvent("chat-1", say("stop"), stop.deps);
  assert.equal(stop.offered.length, 1);
});

test("ORCHESH_BRAIN=0: '/' commands and buttons only; plain words name the buttons (no word list)", async () => {
  const off = { brainOn: false };
  const done = world(SAMPLES.waitStuck!, ownerBrain, off);
  await handleUserEvent("chat-1", say("/done"), done.deps);
  assert.deepEqual(names(done.calls), ["humanDone"]);
  assert.deepEqual(done.offered, [], "no model call");
  const words = world(SAMPLES.waitStuck!, ownerBrain, off);
  await handleUserEvent("chat-1", say("its done"), words.deps);
  assert.deepEqual(words.calls, []);
  assert.deepEqual(words.replies, [CONTROL_TERMS.useButtons]);
  const order = world(SAMPLES.idle!, ownerBrain, off);
  await handleUserEvent("chat-1", say("message chinnu saying hi on whatsapp"), order.deps);
  assert.deepEqual(order.calls, [["start", "chat-1", "message chinnu saying hi on whatsapp"]]);
  const slashOn = world(SAMPLES.waitApprove!, ownerBrain);
  await handleUserEvent("chat-1", say("/no change the message to hello"), slashOn.deps);
  assert.deepEqual(slashOn.calls, [["declineSubmit", "run-1", "change the message to hello"]]);
  assert.deepEqual(slashOn.offered, [], "a / command never goes to the model");
  const unknown = world(SAMPLES.running!, ownerBrain);
  await handleUserEvent("chat-1", say("/frobnicate"), unknown.deps);
  assert.deepEqual(unknown.replies, [CONTROL_TERMS.useButtons]);
});

test("slashIntent: the explicit syntax", () => {
  assert.deepEqual(slashIntent("/done"), { intent: "confirm_done" });
  assert.deepEqual(slashIntent(" /YES "), { intent: "approve" });
  assert.deepEqual(slashIntent("/no"), { intent: "decline" });
  assert.deepEqual(slashIntent("/first check my email"), { intent: "side_task", order: "check my email" });
  assert.deepEqual(slashIntent("/answer 2"), { intent: "answer", option: 2 });
  assert.equal(slashIntent("/new"), null, "an order needs words");
  assert.equal(slashIntent("done"), null);
});

test("other actions: start question, page-load step, review save, rule everywhere", async () => {
  const held = world({ run: null, parkedRunId: null, startAsk: true }, () => ({ intent: "stop" }));
  await handleUserEvent("chat-1", say("forget it"), held.deps);
  assert.deepEqual(held.calls, [["dropStart", "chat-1"]]);
  const load = world(R({ status: "waiting_human", phase: "stuck", stuckLoad: true }), () => ({ intent: "retry_step" }));
  await handleUserEvent("chat-1", say("try again"), load.deps);
  assert.deepEqual(load.calls, [["pageLoadAgain", "run-1"]]);
  const name = world(SAMPLES.done!, () => ({ intent: "answer" }));
  await handleUserEvent("chat-1", say("message chinnu"), name.deps);
  assert.deepEqual(name.calls, [["saveSkill", "run-1", "message chinnu"]], "§6.3 REVIEW: an answer is the name for [Save]");
  const value = world(SAMPLES.waitAnswer!, () => ({ intent: "answer", option: 2 }));
  await handleUserEvent("chat-1", say("the second one"), value.deps);
  assert.deepEqual(value.calls, [["answer", "chat-1", "run-1", "the second one", 2]]);
  for (const [at, f] of Object.entries(SAMPLES)) {
    const w = world(f, ownerBrain);
    await handleUserEvent("chat-1", say("always search before you open a chat"), w.deps);
    assert.deepEqual(w.calls, [["keepRule", "chat-1", "always search before you open a chat"]], at);
  }
});

test("demo and prepare: 'its done' and 'type it again' follow §6.4", async () => {
  const demo = world(R({ status: "running", mode: "demo" }), ownerBrain);
  await handleUserEvent("chat-1", say("its done"), demo.deps);
  assert.deepEqual(demo.calls, [["endRecording", "run-1"]]);
  const again = world(R({ status: "running", mode: "demo" }), ownerBrain);
  await handleUserEvent("chat-1", say("type it again"), again.deps);
  assert.deepEqual(again.calls, [["recordAgain", "run-1"]]);
  const prep = world(R({ status: "waiting_human", mode: "prepare", openGate: { id: "g", kind: "CAPTCHA" } }), ownerBrain);
  await handleUserEvent("chat-1", say("its done"), prep.deps);
  assert.deepEqual(prep.calls, [["stepByYou", "run-1"]]);
  const copy = world(R({ status: "running", mode: "prepare" }), ownerBrain);
  await handleUserEvent("chat-1", say("type it again"), copy.deps);
  assert.deepEqual(copy.calls, [["showCopyCard", "run-1"]]);
  const yes = world(R({ status: "waiting_human", mode: "prepare", openGate: { id: "g", kind: "SUBMIT" } }), ownerBrain);
  await handleUserEvent("chat-1", say("yes"), yes.deps);
  assert.ok(!yes.offered[0]!.includes("approve"), "prepare: approve is not used");
  assert.deepEqual(yes.calls, []);
});
