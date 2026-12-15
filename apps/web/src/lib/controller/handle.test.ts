// CORE2-2 (SPEC-5 §6, I8; D-core2-2a, D-rev19): handleUserEvent with FAKE effects, a FAKE lock and a FAKE brain (no
// DB, no model). Behaviour, not a copy of the table: every state row x every intent -> the effects that ran. The owner's
// phrases: the fake brain plays the model (the phrase -> intent map lives in this test only, never in shipped code).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTROL_TERMS } from "@orchesh/shared";
import { SECRET_NOT_KEPT } from "../brain/context";
import { GATE_CARD_TERMS } from "../engine/gate-cards";
import { claimVia, handleUserEvent, panelIntent, secretGuard, slashIntent, type ClaimEvent, type Effects, type HandleDeps, type ReplyButton, type UserEvent } from "./handle";
import { INTENT_NAMES, type Intent, type IntentName } from "./intent";
import { deriveState, STATE_KEYS, stateKey, type ControllerFacts, type StateKey } from "./state";
import { allowedIntents } from "./table";

type Call = [string, ...unknown[]];
type Over = Partial<Record<keyof Effects, unknown>>;

const EFFECT_NAMES: (keyof Effects)[] = [
  "start", "newChat", "parkRun", "unparkRun", "controlRun", "dropStart", "humanDone", "pageLoadAgain", "steerRun",
  "takeOver", "runSkill", "abortCurrentStep", "approveClick", "confirmReview", "declineSubmit", "answer", "fillLogin", "runAgain", "sendStart", "repost", "keepRule", "saveSkill",
  "summary", "checkPost", "redoStep", "heal", "repairNote", "endRecording", "recordAgain", "stepByYou", "showCopyCard",
];

/** Every effect records its call and answers ok, or what `over` gives (failures too). */
function fakeEffects(calls: Call[], over: Over): Effects {
  const fx = {} as Record<string, (...a: unknown[]) => Promise<unknown>>;
  for (const name of EFFECT_NAMES) {
    fx[name] = async (...args: unknown[]) => {
      calls.push([name, ...args]);
      if (name in over) return over[name];
      return name === "abortCurrentStep" ? true : { ok: true };
    };
  }
  return fx as unknown as Effects;
}

type World = {
  calls: Call[]; replies: string[]; buttons: (ReplyButton[] | undefined)[]; users: string[]; offered: IntentName[][];
  txs: number; rolledBack: number; claimed: Set<string>; deps: HandleDeps; toolRuns: string[];
};

/**
 * One chat. `brain`: what the fake model picks for a phrase (null: no answer); it respects the tool enum like a forced
 * tool call, except with `ignoreEnum`. `locked`: the facts the lock reads (default: the same as the view).
 */
function world(f: ControllerFacts, brain: (text: string) => Intent | null, o: { brainOn?: boolean; over?: Over; ignoreEnum?: boolean; locked?: ControllerFacts; tools?: string[] } = {}): World {
  const w: World = { calls: [], replies: [], buttons: [], users: [], offered: [], txs: 0, rolledBack: 0, claimed: new Set(), deps: undefined as unknown as HandleDeps, toolRuns: [] };
  const effects = fakeEffects(w.calls, o.over ?? {});
  w.deps = {
    facts: async () => f,
    engineLive: () => true, brainOn: o.brainOn ?? true,
    classify: async (_chat, text, view) => {
      w.offered.push(view.allowed);
      w.users.push(text);
      const intent = brain(text);
      if (!intent) return null;
      if (!o.ignoreEnum && !view.allowed.includes(intent.intent)) return { intent: { intent: "question" }, reply: "I can help with that." };
      return { intent, reply: `brain: ${intent.intent}`, ...(o.tools ? { tools: o.tools } : {}) };
    },
    appendUser: async (_c, t) => { w.users.push(t); },
    reply: async (_c, t, b) => { w.replies.push(t); w.buttons.push(b); },
    transaction: async (_chat, fn) => {
      w.txs += 1;
      const before = w.calls.length;
      const mine: string[] = [];
      const claim = async (id: string) => (w.claimed.has(id) ? false : (w.claimed.add(id), mine.push(id), true));
      const tools = w.toolRuns.length;
      const cardTools = async (calls: readonly unknown[], reply: string) => { w.toolRuns.push(...calls.map(String)); return `${reply} (tools ran)`; };
      try {
        return await fn({ facts: o.locked ?? f, claim, effects, cardTools });
      } catch (e) {
        w.rolledBack += 1;
        w.calls.splice(before); // the fake DB drops what the transaction did: the claim and the tools' cards too
        for (const id of mine) w.claimed.delete(id);
        w.toolRuns.splice(tools);
        throw e;
      }
    },
  };
  return w;
}

let seq = 0;
const say = (text: string): UserEvent => ({ via: "words", id: `m-${++seq}`, text });
const press = (intent: unknown, id = `b-${++seq}`): UserEvent => ({ via: "button", id, intent });
const names = (calls: Call[]) => calls.map((c) => c[0]);

type RunF = NonNullable<ControllerFacts["run"]>;
const R = (r: Partial<RunF> & Pick<RunF, "status">): ControllerFacts => ({ run: { id: "run-1", mode: "training", ...r }, parkedRunId: null });

/** One sample chat per table row. */
const ROWS: Record<StateKey, ControllerFacts> = {
  idle: { run: null, parkedRunId: null, chatSkill: true },
  starting: R({ status: "queued" }),
  running: R({ status: "running", phase: "explore" }),
  "wait:answer": R({ status: "waiting_human", phase: "ask" }),
  "wait:login": R({ status: "waiting_human", openGate: { id: "g-login", kind: "LOGIN" } }),
  "wait:code": R({ status: "waiting_human", openGate: { id: "g-otp", kind: "OTP" } }),
  "wait:manual": R({ status: "waiting_human", openGate: { id: "g-pay", kind: "PAYMENT" } }),
  "wait:stuck": R({ status: "waiting_human", phase: "stuck" }),
  "wait:approve": R({ status: "waiting_human", phase: "gate", openGate: { id: "g-submit", kind: "SUBMIT" } }),
  "wait:review": R({ status: "ready_to_submit", phase: "review" }),
  needs_repair: R({ status: "needs_repair", mode: "replay" }),
  parked: R({ status: "paused", pauseReason: "user" }),
  done: R({ status: "done" }),
  failed: R({ status: "failed" }),
};

/** A sample of each intent as the brain would give it (approve / decline from words: no gate id, the open card's). */
const SAMPLE: Record<IntentName, Intent> = {
  answer: { intent: "answer" }, steer: { intent: "steer", hint: "search the name first" }, confirm_done: { intent: "confirm_done" },
  retry_step: { intent: "retry_step" }, approve: { intent: "approve" }, decline: { intent: "decline", instead: "change the message to hello" },
  new_order: { intent: "new_order", order: "play husn song on youtube" }, side_task: { intent: "side_task", order: "check my email" },
  stop: { intent: "stop" }, pause: { intent: "pause" }, resume: { intent: "resume" }, rule: { intent: "rule", rule: "always search first" },
  save: { intent: "save", name: "message chinnu" }, question: { intent: "question" },
};

/**
 * What runs, per row and intent (columns in INTENT_NAMES order). "x" = not allowed: nothing runs; "." = allowed,
 * words only; else the effect names in order. Written from SPEC-5 §6.3 + D-rev19 as behaviour.
 */
const RUNS: Record<StateKey, string> = {
  idle: "x x x runAgain x x start x x x x keepRule x .",
  starting: "answer steerRun x sendStart x x newChat newChat controlRun x x keepRule x .",
  running: "x steerRun checkPost abortCurrentStep+redoStep x x newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:answer": "answer steerRun checkPost repost x x newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:login": "x steerRun checkPost fillLogin x x newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:code": "x steerRun checkPost repost x x newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:manual": "x steerRun checkPost repost x x newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:stuck": "x steerRun humanDone abortCurrentStep+redoStep x x newChat parkRun+start controlRun controlRun x keepRule x .",
  // Panel spec 3 + 4 (owner, 15 Dec): typed words never approve (only the card's own button does): approve x words = x.
  "wait:approve": "x steerRun checkPost abortCurrentStep+redoStep x declineSubmit newChat parkRun+start controlRun controlRun x keepRule x .",
  "wait:review": "x steerRun checkPost abortCurrentStep+redoStep confirmReview declineSubmit newChat parkRun+start controlRun controlRun x keepRule x .",
  needs_repair: "x heal repairNote heal x x newChat parkRun+start controlRun controlRun x keepRule x .",
  parked: "x steerRun controlRun+checkPost controlRun+redoStep x x parkRun+start parkRun+start controlRun x controlRun keepRule x .",
  done: "saveSkill x summary runAgain x x start x x x x keepRule saveSkill .",
  failed: "x x summary runAgain x x start x x x x keepRule x .",
};

/** Words that pass every guard (no digit, no "?", 3+ words) so the fake brain decides. */
const PLAIN = "please do that for me";

test("behaviour of every cell: each state row x each intent runs the right effects (or nothing)", async () => {
  for (const key of STATE_KEYS) {
    assert.equal(stateKey(deriveState(ROWS[key])), key, `sample for ${key}`);
    const want = RUNS[key].split(" ");
    assert.equal(want.length, INTENT_NAMES.length, key);
    for (const [i, intent] of INTENT_NAMES.entries()) {
      const w = world(ROWS[key], () => SAMPLE[intent], { ignoreEnum: true });
      const h = await handleUserEvent("chat-1", say(PLAIN), w.deps);
      const got = w.calls.length ? names(w.calls).join("+") : h.action && h.action.kind !== "not_allowed" ? "." : "x";
      assert.equal(got, want[i], `${key} x ${intent}`);
      // D-rev29: a done at an approve wait closes it and the engine is the one reply (sent: the run goes on; not sent: "I do not see it sent yet").
      assert.equal(w.replies.length, key === "wait:approve" && intent === "confirm_done" ? 0 : 1, `${key} x ${intent}: one reply`);
      if (got !== "x") assert.equal(w.txs, 1, `${key} x ${intent}: one transaction`);
    }
  }
});

// ── the owner's phrases ──

const OWNER: Record<string, Intent> = {
  "its done now": { intent: "confirm_done" },
  "ok sorted it": { intent: "confirm_done" },
  "I pressed Send": { intent: "confirm_done" },
  "type it again": { intent: "retry_step" },
  "please stop that": { intent: "stop" },
  "first check my email": { intent: "side_task", order: "check my email" },
  "play husn song on youtube": { intent: "new_order", order: "play husn song on youtube" },
  "yes": { intent: "approve" },
  "no, change the message to hello": { intent: "decline", instead: "change the message to hello" },
};
const ownerBrain = (t: string) => OWNER[t] ?? { intent: "question" };

const CASES: { phrase: string; at: StateKey; calls: Call[]; over?: Over; reply?: string }[] = [
  { phrase: "its done now", at: "wait:stuck", calls: [["humanDone", "run-1"]] },
  { phrase: "its done now", at: "running", calls: [["checkPost", "run-1", "step"]] },
  { phrase: "ok sorted it", at: "wait:stuck", calls: [["humanDone", "run-1"], ["checkPost", "run-1", "wait"]], over: { humanDone: null } },
  { phrase: "I pressed Send", at: "wait:review", calls: [["checkPost", "run-1", "wait"]] },
  { phrase: "I pressed Send", at: "wait:approve", calls: [["checkPost", "run-1", "wait"]] },
  { phrase: "I pressed Send", at: "done", calls: [["summary", "run-1"]] },
  { phrase: "type it again", at: "running", calls: [["abortCurrentStep", "run-1"], ["redoStep", "run-1"]] },
  { phrase: "type it again", at: "wait:login", calls: [["fillLogin", "run-1"]] },
  { phrase: "type it again", at: "failed", calls: [["runAgain", "chat-1", "run-1"]] },
  { phrase: "please stop that", at: "wait:approve", calls: [["controlRun", "run-1", "stop"]] },
  { phrase: "first check my email", at: "running", calls: [["parkRun", "chat-1", "run-1"], ["start", "chat-1", "check my email"]] },
  { phrase: "play husn song on youtube", at: "running", calls: [["newChat", "play husn song on youtube"]] },
  { phrase: "play husn song on youtube", at: "parked", calls: [["parkRun", "chat-1", "run-1"], ["start", "chat-1", "play husn song on youtube"]] },
  // Panel spec 3 + 4 (owner, 15 Dec): a typed "yes" never approves; the card's own button does. Nothing runs, one reply.
  { phrase: "yes", at: "wait:approve", calls: [], reply: GATE_CARD_TERMS.pressCard },
  { phrase: "no, change the message to hello", at: "wait:approve", calls: [["declineSubmit", "run-1", "change the message to hello"]] },
];

for (const c of CASES) {
  test(`owner: "${c.phrase}" at ${c.at} -> ${c.calls.map((x) => x[0]).join(" + ")}`, async () => {
    const w = world(ROWS[c.at], ownerBrain, c.over ? { over: c.over } : {});
    const h = await handleUserEvent("chat-1", say(c.phrase), w.deps);
    assert.deepEqual(w.calls, c.calls);
    assert.equal(h.intent?.intent, OWNER[c.phrase]!.intent);
    assert.deepEqual(w.replies, c.reply ? [c.reply] : c.at === "wait:approve" && OWNER[c.phrase]!.intent === "confirm_done" ? [] : [`brain: ${OWNER[c.phrase]!.intent}`], "one reply: the brain's words, after the action worked (D-rev29: at an approve wait the engine answers a done)");
  });
}

test("the brain is offered exactly allowedIntents; a model that ignores the list runs nothing", async () => {
  for (const key of STATE_KEYS) {
    const allowed = allowedIntents(deriveState(ROWS[key]));
    for (const name of INTENT_NAMES) {
      const w = world(ROWS[key], () => SAMPLE[name], { ignoreEnum: true });
      const h = await handleUserEvent("chat-1", say(PLAIN), w.deps);
      assert.deepEqual(w.offered, [allowed], key);
      if (!allowed.includes(name)) {
        assert.deepEqual(w.calls, [], `${key} ${name}`);
        assert.equal(w.txs, 0, "no transaction for a refused pick");
        assert.equal(h.ok, false);
        // Owner 15 Dec 2026: an approve at a PAYMENT / DSC / EVC wait points to the card's own buttons instead (nothing runs either way).
        if (name === "approve" && deriveState(ROWS[key]).wait === "manual" && ["PAYMENT", "DSC", "EVC"].includes(deriveState(ROWS[key]).gateKind ?? "")) assert.equal(w.replies[0], GATE_CARD_TERMS.pressUserStep);
        else assert.match(w.replies[0]!, /^I cannot do that now\. You can /);
      }
    }
  }
});

test("\"yes\" at a field review with no gate confirms the values only: never a click, no user submit", async () => {
  const w = world(ROWS["wait:review"], ownerBrain);
  await handleUserEvent("chat-1", say("yes"), w.deps);
  assert.deepEqual(w.calls, [["confirmReview", "run-1"]], "the approve card comes next; nothing is clicked here");
  const slash = world(ROWS["wait:review"], ownerBrain);
  await handleUserEvent("chat-1", say("/yes"), slash.deps);
  assert.deepEqual(slash.calls, [["confirmReview", "run-1"]]);
  const button = world(ROWS["wait:review"], ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit" }), button.deps);
  assert.deepEqual(button.calls, [], "a [Yes] of a gate that is not open is an old card");
});

// ── D-rev19 item 1: the R2 guard at login / OTP / captcha / payment / signing waits and on a password page ──

const SECRET_WAITS: Record<string, ControllerFacts> = Object.fromEntries(
  ["LOGIN", "OTP", "CAPTCHA", "PAYMENT", "DSC", "EVC", "AADHAAR"].map((k) => [k, R({ status: "waiting_human", openGate: { id: `g-${k}`, kind: k } })]),
);
SECRET_WAITS.secretField = R({ status: "running", secretField: true });

test("D-rev19b (a): a code-like token is never kept, never sent to the model, and closes nothing", async () => {
  for (const [at, f] of Object.entries(SECRET_WAITS)) {
    for (const text of ["482913", "my otp is 482913", "x7Kp2", "is it 4829?", "sunshine", "pwd: hunter!x", "Tr0ub4dor&3"]) {
      const w = world(f, ownerBrain);
      const h = await handleUserEvent("chat-1", say(text), w.deps);
      assert.deepEqual(w.offered, [], `${at} "${text}": no model call`);
      assert.deepEqual(w.users, [SECRET_NOT_KEPT], "not stored");
      assert.deepEqual(w.calls, [], "nothing runs, no gate closes");
      assert.equal(w.txs, 0);
      assert.deepEqual(w.replies, [CONTROL_TERMS.typeOnPage], "type it on the page, then say done or press [done]");
      assert.deepEqual(w.buttons[0]!.map((b) => b.intent.intent), ["confirm_done"], "the [done] button");
      assert.equal(h.ok, false);
    }
  }
});

/** The fake model for D-rev19b (b): the owner's done words, a stop, a question, other talk. */
const gateBrain = (text: string): Intent => (/done|sorted|logged in|paid/i.test(text) ? { intent: "confirm_done" } : /stop/i.test(text) ? { intent: "stop" } : { intent: "question" });

test("D-rev19b (b): \"its done\", \"ok sorted\", \"logged in\", \"paid\" go to the brain and close the wait exactly as [done]", async () => {
  for (const [at, f] of Object.entries(SECRET_WAITS)) {
    if (at === "secretField") continue; // a password page with no wait: no gate to close
    const button = world(f, gateBrain);
    await handleUserEvent("chat-1", press({ intent: "confirm_done" }), button.deps);
    for (const text of ["its done", "ok sorted", "logged in", "paid", "done"]) {
      const w = world(f, gateBrain);
      await handleUserEvent("chat-1", say(text), w.deps);
      assert.equal(w.offered.length, 1, `${at} "${text}": the brain picks the intent`);
      assert.deepEqual(w.users, [text], "stored as typed (no secret)");
      assert.deepEqual(w.calls, button.calls, `${at} "${text}" = [done]`);
      assert.equal(w.replies.length, 1);
    }
  }
});

test("D-rev19b (b): stop stops; a question or other talk gets one reply and the wait stays open", async () => {
  for (const [at, f] of Object.entries(SECRET_WAITS)) {
    const stop = world(f, gateBrain);
    await handleUserEvent("chat-1", say("stop please"), stop.deps);
    assert.deepEqual(stop.calls, [["controlRun", "run-1", "stop"]], `${at}: stop`);
    for (const text of ["which number?", "why otp?", "number?", "not received", "resend otp", "no wait", "I did not get the code yet"]) {
      const w = world(f, gateBrain);
      await handleUserEvent("chat-1", say(text), w.deps);
      assert.equal(w.offered.length, 1, `${at} "${text}": the brain answers`);
      assert.deepEqual(w.calls, [], `${at} "${text}": nothing closes`);
      assert.deepEqual(w.replies, ["brain: question"]);
    }
  }
});

test("secretGuard: only at a secret wait; digits, secret shapes and one unknown word; never a sentence or a known short word", () => {
  const otp = deriveState(SECRET_WAITS.OTP!);
  for (const t of ["482913", "x7Kp2", "sunshine", "pwd: hunter!x"]) assert.equal(secretGuard(otp, t), true, t);
  for (const t of ["which number?", "not received", "stop", "paid", "done", "its done", "ok sorted", "logged in", "I did not get the code yet"]) assert.equal(secretGuard(otp, t), false, t);
  assert.equal(secretGuard(deriveState(SECRET_WAITS.secretField!), "sunshine"), true, "a password page");
  assert.equal(secretGuard(deriveState(ROWS.running), "482913"), false, "no secret wait");
  assert.equal(secretGuard(deriveState(ROWS["wait:approve"]), "sunshine"), false, "SUBMIT is no secret wait");
});

test("D-rev22 (2): at a login wait any 1-2 unknown words, and a secret word with a token after it, are the secret", () => {
  const login = deriveState(SECRET_WAITS.LOGIN!);
  for (const t of ["password sunshine", "Tiger Lily", "my pwd sunshine", "sunshine", "my password is sunshine", "pin: hunter", "passcode tiger", "otp: abcdef", "the pwd is Tiger Lily"]) {
    assert.equal(secretGuard(login, t), true, t);
  }
  for (const t of ["where do I type the password?", "what is the otp?", "stop", "done", "logged in", "its done", "ok sorted", "it's done", "not received",
    "the otp is not received", "I did not get the code yet", "password field is empty", "I pressed send"]) {
    assert.equal(secretGuard(login, t), false, t);
  }
});

// ── D-rev19 item 2: [Yes] carries its gate id ──

test("[Yes] / [No] with an old gate id (an old card, another tab) are refused: nothing is clicked", async () => {
  const old = world(ROWS["wait:approve"], ownerBrain);
  const h = await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-old" }), old.deps);
  assert.deepEqual(old.calls, []);
  assert.equal(h.reply, CONTROL_TERMS.oldQuestion);
  const none = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve" }), none.deps);
  assert.deepEqual(none.calls, [], "a button without its gate id is refused");
  const no = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "decline", gateId: "g-old" }), no.deps);
  assert.deepEqual(no.calls, []);
  // Two tabs: the card of tab A (gate g-a) while the chat's run now waits at tab B's gate (g-b).
  const twoTabs = world(R({ status: "waiting_human", phase: "gate", openGate: { id: "g-b", kind: "SUBMIT" } }), ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-a" }), twoTabs.deps);
  assert.deepEqual(twoTabs.calls, []);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-b" }), twoTabs.deps);
  assert.deepEqual(twoTabs.calls, [["approveClick", "run-1", "g-b"]]);
});

test("panel spec 3: only the card's button clicks (the word yes runs nothing); panel continue = \"I pressed Send\"", async () => {
  const words = world(ROWS["wait:approve"], ownerBrain);
  const said = await handleUserEvent("chat-1", say("yes"), words.deps);
  assert.deepEqual(words.calls, [], "a typed yes never approves");
  assert.deepEqual(words.replies, [GATE_CARD_TERMS.pressCard]);
  assert.equal(said.ok, false);
  const button = world(ROWS["wait:approve"], ownerBrain);
  const h = await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit" }), button.deps);
  assert.deepEqual(button.calls, [["approveClick", "run-1", "g-submit"]]);
  assert.deepEqual(button.replies, [], "a button gets its status line back, no chat card");
  assert.equal(h.reply, CONTROL_TERMS.done.approve_click);
  const panel = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", { via: "panel", id: "f-1", frame: { t: "continue" } }, panel.deps);
  const sent = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", say("I pressed Send"), sent.deps);
  assert.deepEqual(panel.calls, sent.calls);
});

// ── D-rev19 item 3: one transaction, the state checked again under the lock, one event once ──

test("a double click does nothing the second time (idempotency key per event)", async () => {
  const w = world(ROWS.running, ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "pause" }, "card-7:run_pause"), w.deps);
  const again = await handleUserEvent("chat-1", press({ intent: "pause" }, "card-7:run_pause"), w.deps);
  assert.deepEqual(w.calls, [["controlRun", "run-1", "pause"]]);
  assert.equal(again.ok, false);
  assert.equal(again.reply, "");
});

test("the state moved between the brain's view and the lock: nothing runs, one honest line", async () => {
  const w = world(ROWS["wait:approve"], ownerBrain, { locked: R({ status: "running", phase: "explore" }) });
  const h = await handleUserEvent("chat-1", say("yes"), w.deps);
  assert.deepEqual(w.calls, [], "no click: the approve wait is gone");
  assert.deepEqual(w.replies, [CONTROL_TERMS.movedOn]);
  assert.equal(h.ok, false);
  // A button is checked against the locked state only.
  const b = world(ROWS.running, ownerBrain, { locked: R({ status: "done" }) });
  await handleUserEvent("chat-1", press({ intent: "pause" }), b.deps);
  assert.deepEqual(b.calls, [], "pause after the end is refused under the lock");
});

test("park_and_start is one transaction: a failed start undoes the park", async () => {
  const w = world(ROWS.running, ownerBrain, { over: { start: { ok: false, say: "I could not start that." } } });
  const h = await handleUserEvent("chat-1", say("first check my email"), w.deps);
  assert.equal(w.txs, 1);
  assert.equal(w.rolledBack, 1);
  assert.deepEqual(w.calls, [], "the park is rolled back with the failed start");
  assert.deepEqual(w.replies, ["I could not start that."]);
  assert.equal(h.ok, false);
});

// ── D-rev19 item 4: demo / prepare never skip the check at login, code, manual waits ──

test("demo: auto-continue at a LOGIN wait checks the page (no end of recording)", async () => {
  const w = world(R({ status: "waiting_human", mode: "demo", openGate: { id: "g", kind: "LOGIN" } }), ownerBrain);
  await handleUserEvent("chat-1", { via: "panel", id: "f-2", frame: { t: "continue", auto: true } }, w.deps);
  assert.deepEqual(w.calls, [["checkPost", "run-1", "wait"]]);
});

test("prepare: a secret typed at a captcha wait marks no step done", async () => {
  const w = world(R({ status: "waiting_human", mode: "prepare", openGate: { id: "g", kind: "CAPTCHA" } }), () => ({ intent: "confirm_done" }));
  await handleUserEvent("chat-1", say("x7Kp2"), w.deps);
  assert.deepEqual(w.calls, [], "the secret runs nothing");
  await handleUserEvent("chat-1", say("done it"), w.deps);
  assert.deepEqual(w.calls, [["checkPost", "run-1", "wait"]], "D-rev19b: a typed done = [done] (a check, never step_by_you)");
  const button = world(R({ status: "waiting_human", mode: "prepare", openGate: { id: "g", kind: "CAPTCHA" } }), ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "confirm_done" }), button.deps);
  assert.deepEqual(button.calls, [["checkPost", "run-1", "wait"]], "the [done] button checks, never step_by_you");
});

test("demo / prepare on their own rows: done ends the recording, again shows the copy card", async () => {
  const demo = world(R({ status: "running", mode: "demo" }), () => ({ intent: "confirm_done" }));
  await handleUserEvent("chat-1", say(PLAIN), demo.deps);
  assert.deepEqual(demo.calls, [["endRecording", "run-1"]]);
  const prep = world(R({ status: "running", mode: "prepare" }), () => ({ intent: "retry_step" }));
  await handleUserEvent("chat-1", say(PLAIN), prep.deps);
  assert.deepEqual(prep.calls, [["showCopyCard", "run-1"]]);
});

// ── failures and words ──

const CODE_WORDS = /\b(gate|session|run_id|runId|null|undefined|error|exception|stack)\b/i;

test("every effect failure is told in plain words (the brain's promise never shows)", async () => {
  for (const key of STATE_KEYS) {
    for (const name of INTENT_NAMES) {
      const fails: Over = Object.fromEntries(EFFECT_NAMES.map((n) => [n, n === "abortCurrentStep" ? false : { ok: false }]));
      const w = world(ROWS[key], () => SAMPLE[name], { ignoreEnum: true, over: fails });
      const h = await handleUserEvent("chat-1", say(PLAIN), w.deps);
      if (!w.calls.length) continue;
      assert.equal(h.ok, false, `${key} ${name}`);
      assert.deepEqual(w.replies, [CONTROL_TERMS.failed], `${key} ${name}`);
      assert.doesNotMatch(w.replies[0]!, CODE_WORDS);
    }
  }
  const said = world(ROWS.running, ownerBrain, { over: { newChat: { ok: false, say: "The browser is busy with another task." } } });
  await handleUserEvent("chat-1", say("play husn song on youtube"), said.deps);
  assert.deepEqual(said.replies, ["The browser is busy with another task."]);
});

test("a code fact replaces the brain's words; no model answer is one honest line", async () => {
  const said = world(ROWS.running, ownerBrain, { over: { newChat: { ok: true, say: "I started it in chat 2." } } });
  await handleUserEvent("chat-1", say("play husn song on youtube"), said.deps);
  assert.deepEqual(said.replies, ["I started it in chat 2."]);
  const none = world(ROWS.running, () => null);
  const h = await handleUserEvent("chat-1", say(PLAIN), none.deps);
  assert.deepEqual(none.calls, []);
  assert.deepEqual(none.replies, [CONTROL_TERMS.noThink]);
  assert.equal(h.ok, false);
});

test("resume: a parked side task is unparked (J7); a user pause resumes in place", async () => {
  const side = world({ run: { id: "run-2", mode: "training", status: "done" }, parkedRunId: "run-1" }, () => ({ intent: "resume" }));
  await handleUserEvent("chat-1", say(PLAIN), side.deps);
  assert.deepEqual(side.calls, [["unparkRun", "chat-1", "run-1"]]);
  const sideNew = world({ run: { id: "run-2", mode: "training", status: "done" }, parkedRunId: "run-1" }, () => SAMPLE.new_order);
  await handleUserEvent("chat-1", say(PLAIN), sideNew.deps);
  assert.deepEqual(sideNew.calls, [["start", "chat-1", "play husn song on youtube"]], "already parked: just start");
  const busy = world({ run: { id: "run-2", mode: "training", status: "running" }, parkedRunId: "run-1" }, () => SAMPLE.side_task);
  await handleUserEvent("chat-1", say(PLAIN), busy.deps);
  assert.deepEqual(busy.calls, [["newChat", "check my email"]], "one parked run per chat: a second side task goes to a new chat");
});

test("panel frames: skip keeps its own path, take_over is pause (D-core2-2d, A1); a bad button runs nothing", async () => {
  assert.equal(panelIntent({ t: "control", action: "skip" }), null);
  const p = world(ROWS.running, ownerBrain);
  const r = await handleUserEvent("chat-1", { via: "panel", id: "f-skip", frame: { t: "control", action: "skip" } }, p.deps);
  assert.deepEqual(p.calls, []);
  assert.equal(r.reply, "");
  assert.deepEqual(panelIntent({ t: "control", action: "take_over" }), { intent: "pause" });
  const t = world(ROWS.running, ownerBrain);
  await handleUserEvent("chat-1", { via: "panel", id: "f-take", frame: { t: "control", action: "take_over" } }, t.deps);
  assert.deepEqual(t.calls, [["controlRun", "run-1", "pause"]], "the panel's take_over is a pause of the run (the loop adds its reason)");
  const bad = world(ROWS.running, ownerBrain);
  const b = await handleUserEvent("chat-1", press({ intent: "click_anything" }), bad.deps);
  assert.equal(b.ok, false);
  assert.deepEqual(bad.calls, []);
});

test("ORCHESH_BRAIN=0: '/' commands and buttons only; plain words name the buttons (no word list)", async () => {
  const off = { brainOn: false };
  const done = world(ROWS["wait:stuck"], ownerBrain, off);
  await handleUserEvent("chat-1", say("/done"), done.deps);
  assert.deepEqual(names(done.calls), ["humanDone"]);
  assert.deepEqual(done.offered, [], "no model call");
  const words = world(ROWS["wait:stuck"], ownerBrain, off);
  await handleUserEvent("chat-1", say("its done now"), words.deps);
  assert.deepEqual(words.calls, []);
  assert.deepEqual(words.replies, [CONTROL_TERMS.useButtons]);
  const order = world(ROWS.idle, ownerBrain, off);
  await handleUserEvent("chat-1", say("message chinnu saying hi on whatsapp"), order.deps);
  assert.deepEqual(order.calls, [["start", "chat-1", "message chinnu saying hi on whatsapp"]]);
  const no = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", say("/no change the message to hello"), no.deps);
  assert.deepEqual(no.calls, [["declineSubmit", "run-1", "change the message to hello"]]);
  const unknown = world(ROWS.running, ownerBrain);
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

test("other actions: start question, page-load step, review name, a choice", async () => {
  const held = world({ run: null, parkedRunId: null, startAsk: true }, () => ({ intent: "stop" }));
  await handleUserEvent("chat-1", say(PLAIN), held.deps);
  assert.deepEqual(held.calls, [["dropStart", "chat-1"]]);
  const load = world(R({ status: "waiting_human", phase: "stuck", stuckLoad: true }), () => ({ intent: "retry_step" }));
  await handleUserEvent("chat-1", say(PLAIN), load.deps);
  assert.deepEqual(load.calls, [["pageLoadAgain", "run-1"]]);
  const name = world(ROWS.done, () => ({ intent: "answer" }));
  await handleUserEvent("chat-1", say("message chinnu on whatsapp"), name.deps);
  assert.deepEqual(name.calls, [["saveSkill", "run-1", "message chinnu on whatsapp"]], "§6.3 REVIEW: an answer is the name for [Save]");
  const value = world(ROWS["wait:answer"], () => ({ intent: "answer", option: 2 }));
  await handleUserEvent("chat-1", say("the second one please"), value.deps);
  assert.deepEqual(value.calls, [["answer", "chat-1", "run-1", "the second one please", 2]]);
});

// ── the event-id store (lane core2-5: migration 0020 `controller_events` + `claimEvent(tx, chatId, eventId)`) ──

test("claimVia binds claimEvent(tx, chatId, eventId) to LockedChat.claim: a new row once, then false", async () => {
  type FakeTx = { name: string };
  const rows = new Set<string>();
  const seen: [string, string, string][] = [];
  // INSERT … ON CONFLICT DO NOTHING: true only when the row is new (per chat + event id).
  const claimEvent: ClaimEvent<FakeTx> = async (tx, chatId, eventId) => {
    seen.push([tx.name, chatId, eventId]);
    const k = `${chatId}\u0000${eventId}`;
    if (rows.has(k)) return false;
    rows.add(k);
    return true;
  };
  const tx = { name: "tx-1" };
  const claim = claimVia(claimEvent, tx, "chat-1");
  assert.equal(await claim("card-9:run_pause"), true);
  assert.equal(await claim("card-9:run_pause"), false, "a double click");
  assert.equal(await claimVia(claimEvent, tx, "chat-2")("card-9:run_pause"), true, "the key is per chat");
  assert.deepEqual(seen[0], ["tx-1", "chat-1", "card-9:run_pause"], "the caller's transaction and chat go through");

  // Through handleUserEvent: the same button twice runs once.
  const w = world(ROWS.running, ownerBrain);
  const base = w.deps.transaction;
  w.deps.transaction = (chatId, fn) => base(chatId, (t) => fn({ ...t, claim: claimVia(claimEvent, { name: "tx-h" }, chatId) }));
  await handleUserEvent("chat-3", press({ intent: "pause" }, "card-1:run_pause"), w.deps);
  const again = await handleUserEvent("chat-3", press({ intent: "pause" }, "card-1:run_pause"), w.deps);
  assert.deepEqual(w.calls, [["controlRun", "run-1", "pause"]]);
  assert.equal(again.ok, false);
});

test("a pause keeps [stop] under the one reply", async () => {
  const w = world(ROWS.running, () => ({ intent: "pause" }));
  await handleUserEvent("chat-1", say(PLAIN), w.deps);
  assert.deepEqual(w.calls, [["controlRun", "run-1", "pause"]]);
  assert.deepEqual(w.buttons[0]?.map((b) => b.intent.intent), ["stop"]);
});

test("D-rev22 (3): a button approve with no gate id is old only at wait:approve; at the field review it confirms", async () => {
  const review = world(ROWS["wait:review"]!, ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve" }), review.deps);
  assert.deepEqual(review.calls, [["confirmReview", "run-1"]], "the run page's confirm at a learning field review");
  const gate = world(ROWS["wait:approve"]!, ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve" }), gate.deps);
  assert.deepEqual(gate.calls, [], "a [Yes] with no gate id never clicks Send");
});

test("D-rev22 (5): a failed effect rolls back its claim (the same event may run again) and says why in plain words", async () => {
  const w = world(R({ status: "waiting_human", openGate: { id: "g", kind: "SUBMIT" } }), () => ({ intent: "confirm_done" }), { over: { checkPost: { ok: false, say: "I see no sent message yet." } } });
  const ev = say("its done");
  await handleUserEvent("chat-1", ev, w.deps);
  assert.equal(w.rolledBack, 1);
  assert.equal(w.claimed.has(ev.id), false, "not claimed: it did not work");
  assert.deepEqual(w.replies, ["I see no sent message yet."]);
});

test("D-rev22 (5): the same press twice (a double click: one card message id + action) runs once", async () => {
  for (const intent of ["stop", "confirm_done"] as const) {
    const f = intent === "stop" ? ROWS.running! : R({ status: "waiting_human", openGate: { id: "g", kind: "LOGIN" } });
    const w = world(f, ownerBrain);
    const ev = press({ intent }, "c:msg-1:continue");
    await handleUserEvent("chat-1", ev, w.deps);
    await handleUserEvent("chat-1", ev, w.deps);
    assert.equal(w.calls.length, 1, `${intent}: one effect for two clicks (${JSON.stringify(w.calls)})`);
  }
});

test("D-rev22 (6): the brain's card tools run only after the allowed check and the action, under the lock", async () => {
  const off = world(ROWS.idle!, () => ({ intent: "stop" }), { ignoreEnum: true, tools: ["ask_value"] });
  await handleUserEvent("chat-1", say("stop"), off.deps);
  assert.deepEqual(off.toolRuns, [], "a pick outside the allowed list runs no tool");
  const failed = world(R({ status: "waiting_human", openGate: { id: "g", kind: "SUBMIT" } }), () => ({ intent: "confirm_done" }), { tools: ["ask_value"], over: { checkPost: { ok: false } } });
  await handleUserEvent("chat-1", say("its done"), failed.deps);
  assert.deepEqual(failed.toolRuns, [], "a failed action runs no tool");
  const ok = world(ROWS.running!, () => ({ intent: "question" }), { tools: ["ask_choice"] });
  await handleUserEvent("chat-1", say("which one?"), ok.deps);
  assert.deepEqual(ok.toolRuns, ["ask_choice"]);
  assert.deepEqual(ok.replies, ["brain: question (tools ran)"]);
  assert.equal(ok.txs, 1, "in the locked transaction");
});

test("D-rev22 (4): card buttons through the controller: done_anyway, the rule card and the field review's own button", async () => {
  const stuck = world(ROWS["wait:stuck"]!, ownerBrain);
  await handleUserEvent("chat-1", { via: "button", id: "c:m1:done_anyway", intent: { intent: "confirm_done" }, force: "s04" }, stuck.deps);
  assert.deepEqual(stuck.calls[0], ["humanDone", "run-1", "s04"], "Continue anyway? [yes]: the stuck step as the user's");
  const submit = world(ROWS["wait:approve"]!, ownerBrain, { over: { checkPost: { ok: false } } });
  await handleUserEvent("chat-1", { via: "button", id: "c:m2:done_anyway", intent: { intent: "confirm_done" }, force: "s04" }, submit.deps);
  assert.deepEqual(submit.calls, [], "never at a SUBMIT wait: a check that fails, rolled back (nothing closed)");
  const rule = { domain: "site.test", action: "navigate", verdict: "allow" };
  const ask = world(ROWS["wait:answer"]!, ownerBrain);
  await handleUserEvent("chat-1", { via: "button", id: "c:m3:rule", intent: { intent: "answer" }, rule }, ask.deps);
  assert.deepEqual(ask.calls, [["answer", "chat-1", "run-1", "", undefined, rule]]);
  const idle = world(ROWS.idle!, ownerBrain);
  await handleUserEvent("chat-1", { via: "button", id: "c:m4:rule", intent: { intent: "answer" }, rule }, idle.deps);
  assert.deepEqual(idle.calls, [], "no open question: the rule card answers nothing");
  const review = world(ROWS["wait:review"]!, ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "confirm_done" }), review.deps);
  assert.deepEqual(review.calls, [["checkPost", "run-1", "wait", { pressed: true }]], "the card's \"I pressed Send\" is the press");
  const words = world(ROWS["wait:review"]!, () => ({ intent: "confirm_done" }));
  await handleUserEvent("chat-1", say("I pressed Send"), words.deps);
  assert.deepEqual(words.calls, [["checkPost", "run-1", "wait"]], "typed words are never the press");
});

test("D-core2-2d: the side panel's [Yes] is the chat's [Yes] for that gate id only (D-cc2)", async () => {
  const button = world(ROWS["wait:approve"], ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit" }), button.deps);
  const panel = world(ROWS["wait:approve"], ownerBrain);
  const h = await handleUserEvent("chat-1", { via: "panel", id: "panel:run-1:7", frame: { t: "approve", gateId: "g-submit" } }, panel.deps);
  assert.deepEqual(panel.calls, button.calls, "the same click as the chat's [Yes]");
  assert.equal(h.ok, true);
  const old = world(ROWS["wait:approve"], ownerBrain);
  const o = await handleUserEvent("chat-1", { via: "panel", id: "panel:run-1:8", frame: { t: "approve", gateId: "g-old" } }, old.deps);
  assert.deepEqual(old.calls, [], "another gate's [Yes] clicks nothing");
  assert.equal(o.reply, CONTROL_TERMS.oldQuestion);
  const twice = world(ROWS["wait:approve"], ownerBrain);
  for (let i = 0; i < 2; i++) await handleUserEvent("chat-1", { via: "panel", id: "panel:run-1:9", frame: { t: "approve", gateId: "g-submit" } }, twice.deps);
  assert.equal(twice.calls.length, 1, "a resent frame (same run id + seq) clicks once");
  const idle = world(ROWS.running, ownerBrain);
  await handleUserEvent("chat-1", { via: "panel", id: "panel:run-1:10", frame: { t: "approve", gateId: "g-submit" } }, idle.deps);
  assert.deepEqual(idle.calls, [], "no approve wait: nothing is clicked");
});

test("D-core2-2d: take over (a card or the run page) is pause with its reason: the takeOver effect", async () => {
  const w = world(ROWS.running, ownerBrain);
  await handleUserEvent("chat-1", { via: "button", id: "c:m1:take_over", intent: { intent: "pause" }, takeOver: true }, w.deps);
  assert.deepEqual(w.calls, [["takeOver", "run-1"]]);
});

test("D-core2-2d (step 4): check_wait asks checkWait first; not_yet = one reply, nothing closes", async () => {
  const ok = world(ROWS["wait:login"]!, ownerBrain);
  await handleUserEvent("chat-1", press({ intent: "confirm_done" }), ok.deps);
  assert.deepEqual(ok.calls, [["checkPost", "run-1", "wait"]], "today: ok (the current [done])");
  const seen: unknown[] = [];
  const later = world(ROWS["wait:login"]!, ownerBrain);
  later.deps.checkWait = async (f) => (seen.push(f), { ok: false, notYet: "The page still shows the login." });
  const h = await handleUserEvent("chat-1", press({ intent: "confirm_done" }), later.deps);
  assert.deepEqual(later.calls, [], "not_yet: no effect runs");
  assert.equal(h.reply, "The page still shows the login.");
  assert.equal(later.claimed.size, 0, "not claimed: the user may press again after the step");
  assert.equal((seen[0] as { run: { id: string } }).run.id, "run-1");
});

test("CORE2-2f: [done] and typed done call waitPost before the lock; fail keeps the wait open, pass / unknown close as today", async () => {
  for (const state of ["pass", "fail", "unknown"] as const) {
    for (const mk of ["button", "words"] as const) {
      const w = world(ROWS["wait:review"]!, mk === "words" ? () => ({ intent: "confirm_done" }) : ownerBrain);
      const seen: string[] = [];
      w.deps.waitPost = async (id) => (seen.push(id), { state, reason: "x" });
      const h = await handleUserEvent("chat-1", mk === "button" ? press({ intent: "confirm_done" }) : say("its done"), w.deps);
      assert.deepEqual(seen, ["run-1"], "asked once, with the run id");
      if (state === "fail") {
        assert.deepEqual(w.calls, [], "fail: nothing closes (no checkPost, no humanDone)");
        assert.equal(h.ok, false);
        assert.equal(h.reply, CONTROL_TERMS.waitNotDone(null, "review"));
        assert.equal(w.claimed.size, 0, "the event is not claimed: press again after the step");
      } else {
        assert.deepEqual(w.calls, [mk === "button" ? ["checkPost", "run-1", "wait", { pressed: true }] : ["checkPost", "run-1", "wait"]], `${state}: today's close path`);
        assert.equal(h.ok, true);
      }
    }
  }
  // D-rev29: at approve (SUBMIT) no look is asked (the extension holds the gate); [done] goes to checkPost (the close path).
  const s = world(ROWS["wait:approve"]!, ownerBrain);
  let seenApprove = 0;
  s.deps.waitPost = async () => (seenApprove++, { state: "fail", reason: "x" });
  await handleUserEvent("chat-1", press({ intent: "confirm_done" }), s.deps);
  assert.equal(seenApprove, 0);
  assert.deepEqual(s.calls, [["checkPost", "run-1", "wait"]]);
  // checkPost models the engine's "not sent": one reply that fits the wait, nothing closes.
  const f = world(ROWS["wait:approve"]!, () => ({ intent: "confirm_done" }), { over: { checkPost: { ok: false, say: CONTROL_TERMS.waitNotDone("SUBMIT", "approve", "Send") } } });
  const hf = await handleUserEvent("chat-1", say("its done"), f.deps);
  assert.equal(hf.ok, false);
  assert.match(hf.reply, /Press Yes and I click Send/);
  assert.match(CONTROL_TERMS.waitNotDone(null, "review"), /I pressed Send/);
  const login = world(ROWS["wait:login"]!, ownerBrain);
  let looked = 0;
  login.deps.waitPost = async () => (looked++, { state: "fail" });
  await handleUserEvent("chat-1", press({ intent: "confirm_done" }), login.deps);
  assert.equal(looked, 0, "a login / code wait is held in the extension: no look before it closes (the engine checks after)");
  assert.deepEqual(login.calls, [["checkPost", "run-1", "wait"]]);
  const other = world(ROWS.running!, ownerBrain);
  let asked = 0;
  other.deps.waitPost = async () => (asked++, { state: "fail" });
  await handleUserEvent("chat-1", press({ intent: "stop" }), other.deps);
  assert.equal(asked, 0, "only check_wait looks at the page");
});

test("D-rev24 (3): [run it] on \"I know this one\" is new_order for that skill; with a task open here it runs nothing", async () => {
  const idle = world(ROWS.idle!, ownerBrain);
  await handleUserEvent("chat-1", { via: "button", id: "c:m1:run_start", intent: { intent: "new_order", order: "message chinnu" }, skill: { subagentId: "s-1", order: "message chinnu" } }, idle.deps);
  assert.deepEqual(idle.calls, [["runSkill", "chat-1", "s-1", "message chinnu"]]);
  const busy = world(ROWS.running!, ownerBrain);
  const h = await handleUserEvent("chat-1", { via: "button", id: "c:m2:run_start", intent: { intent: "new_order", order: "message chinnu" }, skill: { subagentId: "s-1" } }, busy.deps);
  assert.deepEqual(busy.calls, [], "no second run while a task is open in this chat");
  assert.equal(h.ok, false);
});

test("D-rev30: waitNotDone names the real button; with no [Yes] button it says to send it in the tab", () => {
  assert.match(CONTROL_TERMS.waitNotDone("SUBMIT", "approve", "Submit"), /Press Yes and I click Submit/);
  assert.doesNotMatch(CONTROL_TERMS.waitNotDone("SUBMIT", "approve", "Submit"), /click Send/);
  assert.match(CONTROL_TERMS.waitNotDone("SUBMIT", "approve"), /Send it in the tab, then say done/);
});

test("D-rev31: a done at approve while no engine holds the run here closes nothing and says so honestly", async () => {
  const w = world(ROWS["wait:approve"]!, () => ({ intent: "confirm_done" }));
  w.deps.engineLive = () => false;
  const h = await handleUserEvent("chat-1", say("its done"), w.deps);
  assert.deepEqual(w.calls, [], "the gate is not closed unverified");
  assert.equal(h.ok, false);
  assert.equal(h.reply, "I check the page when the run is back. Press Yes and I click Send.");
  assert.equal(w.claimed.size, 0);
});

test("D-rev33: engineAway names the gate's real button (fallback Send)", async () => {
  assert.equal(CONTROL_TERMS.engineAway("Submit"), "I check the page when the run is back. Press Yes and I click Submit.");
  assert.equal(CONTROL_TERMS.engineAway(), "I check the page when the run is back. Press Yes and I click Send.");
  const w = world(R({ status: "waiting_human", phase: "gate", openGate: { id: "g-submit", kind: "SUBMIT", label: "Submit" } }), () => ({ intent: "confirm_done" }));
  w.deps.engineLive = () => false;
  const h = await handleUserEvent("chat-1", say("its done"), w.deps);
  assert.equal(h.reply, "I check the page when the run is back. Press Yes and I click Submit.");
});

test("D-rev34: the gate label comes from the replay's approve step when training has none", async () => {
  const { labelOf } = await import("./load");
  const { approveTargetOf } = await import("../engine/step-saver");
  const step = { id: "s5", gate: "SUBMIT", target: { role: "button", label: ["Submit  \n form"] } } as never;
  assert.deepEqual(labelOf(approveTargetOf(step)?.label), { label: "Submit form" });
  assert.deepEqual(labelOf(undefined), {});
  assert.equal(CONTROL_TERMS.engineAway(labelOf(approveTargetOf(step)?.label).label), "I check the page when the run is back. Press Yes and I click Submit form.");
});

test("D-rev31: a no-check approve gate (no postcondition) offers only [Yes], never \"do it yourself\"", () => {
  const t = CONTROL_TERMS.waitNotDone("SUBMIT", "approve", "Send", true);
  assert.equal(t, "I cannot see from the page whether it was sent. Press Yes and I click Send.");
  assert.doesNotMatch(t, /yourself/);
  assert.match(CONTROL_TERMS.waitNotDone("SUBMIT", "approve", "Send", false), /do it yourself/);
});

test("D-rev32 (1): a steer of a QUEUED run (starting) is checked too; an answer at starting (the site question) is not", async () => {
  const q = world(ROWS.starting!, () => ({ intent: "steer", hint: "message chinnu saying hi" }) as Intent);
  let asked = 0;
  q.deps.sameTask = async () => (asked++, "order");
  await handleUserEvent("chat-1", say("message chinnu saying hi"), q.deps);
  assert.equal(asked, 1, "checked");
  assert.ok(!names(q.calls).includes("steerRun"), "never kept as the queued run's hint");
  assert.deepEqual(names(q.calls), ["newChat"]);
});

test("D-rev32 (2): a secret- or PII-looking message never rides on the which-task buttons", async () => {
  for (const text of ["use password Hunter2!x9 to log in", "my pan is ABCPE1234F use it"]) {
    const w = world(ROWS.running!, () => ({ intent: "steer", hint: "log in" }) as Intent);
    w.deps.sameTask = async () => "unknown";
    await handleUserEvent("chat-1", say(text), w.deps);
    assert.match(w.replies.at(-1) ?? "", /^Is this for the running/);
    assert.match(w.replies.at(-1) ?? "", /Please say it again without the secret \(I type secrets from your saved values\)\.$/);
    assert.doesNotMatch(w.replies.at(-1) ?? "", /Hunter2|ABCPE1234F/, "value-blind");
    const stored = JSON.stringify(w.buttons.at(-1) ?? []);
    assert.doesNotMatch(stored, /Hunter2|ABCPE1234F/, "not in the buttons");
    assert.equal((w.buttons.at(-1) ?? []).length, 0, "no buttons: the user says it again");
  }
  // A plain message keeps both buttons, with its words.
  const ok = world(ROWS.running!, () => ({ intent: "steer", hint: "message chinnu" }) as Intent);
  ok.deps.sameTask = async () => "unknown";
  await handleUserEvent("chat-1", say("message chinnu saying hi"), ok.deps);
  assert.deepEqual((ok.buttons.at(-1) ?? []).map((b) => b.words?.text), ["message chinnu saying hi", "message chinnu saying hi"]);
  assert.doesNotMatch(ok.replies.at(-1) ?? "", /without the secret/, "a plain message gets no secret line");
});

test("D-rev32 (4): decline with `instead` at the approve card: words of another task are not kept as the change", async () => {
  const brain = () => ({ intent: "decline", instead: "message chinnu saying hi" }) as Intent;
  const o = world(ROWS["wait:approve"]!, brain);
  o.deps.sameTask = async () => "order";
  await handleUserEvent("chat-1", say("no, message chinnu saying hi"), o.deps);
  const call = o.calls.find((c) => c[0] === "declineSubmit");
  assert.ok(call, "still a no: nothing is clicked");
  assert.equal(call![2], undefined, "the other task's words are not the instead");
  const s = world(ROWS["wait:approve"]!, () => ({ intent: "decline", instead: "change the message to hello" }) as Intent);
  s.deps.sameTask = async () => "same_task";
  await handleUserEvent("chat-1", say("no, change the message to hello"), s.deps);
  assert.equal(s.calls.find((c) => c[0] === "declineSubmit")![2], "change the message to hello");
});

// ── EXT (lane X): the cover flag and the steer count pass through as checked data ─────────────────────────────────────
test("EXT: [Yes, N] reaches approveClick as the boolean true; a plain Yes passes none", async () => {
  const w = world(ROWS["wait:approve"], () => null);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit", cover: true }), w.deps);
  assert.deepEqual(w.calls.find((c) => c[0] === "approveClick"), ["approveClick", "run-1", "g-submit", true]);
  const p = world(ROWS["wait:approve"], () => null);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit" }), p.deps);
  assert.deepEqual(p.calls.find((c) => c[0] === "approveClick"), ["approveClick", "run-1", "g-submit"]);
});

test("EXT: the brain's steer repeat_count (1..20) goes to the run; another number is dropped and the steer goes on", async () => {
  const good = world(ROWS.running, () => ({ intent: "steer", hint: "stop after 5", repeat_count: 5 }) as Intent);
  await handleUserEvent("chat-1", say("stop after 5"), good.deps);
  assert.deepEqual(good.calls.find((c) => c[0] === "steerRun"), ["steerRun", "run-1", "stop after 5", 5, "stop after 5"], "the user's own words go along (fix-ordervals correction)");
  for (const bad of [25, 0, -1, 2.5, "5"]) {
    const w = world(ROWS.running, () => ({ intent: "steer", hint: "stop after 25", repeat_count: bad }) as unknown as Intent);
    await handleUserEvent("chat-1", say("stop after 25"), w.deps);
    assert.deepEqual(w.calls.find((c) => c[0] === "steerRun"), ["steerRun", "run-1", "stop after 25", undefined, "stop after 25"], `${String(bad)} dropped`);
  }
});

// ── D-stop (15 Dec, owner): words that name the act at an open approve card ARE the Yes (code reads the verb, no model) ──

// Panel spec 3 + 4 (owner, 15 Dec) replaces it: the words are read as the act (no model call) but never press: the card's button does.
test("panel spec 3: \"click send\" / \"submit it\" at an open approve card press nothing (the card's button does), with no model call", async () => {
  for (const text of ["click send", "submit it", "file it now", "please press the submit button"]) {
    const w = world(ROWS["wait:approve"], () => ({ intent: "question" }));
    await handleUserEvent("chat-1", say(text), w.deps);
    assert.deepEqual(w.calls, [], text);
    assert.deepEqual(w.replies, [GATE_CARD_TERMS.pressCard], text);
    assert.deepEqual(w.offered, [], `${text}: the model was not asked`);
    assert.deepEqual(w.users, [text], "the owner's words are kept in the chat");
  }
});

test("D-stop: words inside a message body or a negation are not the Yes (the model reads them as before)", async () => {
  for (const text of ["tell ravi to submit it", "message chinnu saying send it", "do not submit", "no, change the message to hello"]) {
    const w = world(ROWS["wait:approve"], ownerBrain);
    await handleUserEvent("chat-1", say(text), w.deps);
    assert.equal(w.offered.length, 1, `${text}: the model picks the intent`);
    assert.ok(!w.calls.some((c) => c[0] === "approveClick"), `${text}: nothing clicked by the verb rule`);
  }
  // Not at an approve wait: "submit it" is not a Yes for anything (a payment wait, a running run): the model picks as before.
  for (const key of ["wait:manual", "running"] as const) {
    const w = world(ROWS[key], () => ({ intent: "question" }));
    await handleUserEvent("chat-1", say("submit it"), w.deps);
    assert.ok(!w.calls.some((c) => c[0] === "approveClick"), key);
  }
});

// ── Panel spec 3 + 4 (owner, 15 Dec): approval and draft cards ──

test("panel spec 3: the approval card's press carries its gate and page signature to the click", async () => {
  const w = world(ROWS["wait:approve"], () => null);
  await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-submit", pageSig: "0123456789abcdef" }), w.deps);
  assert.deepEqual(w.calls, [["approveClick", "run-1", "g-submit", undefined, { pageSig: "0123456789abcdef" }]]);
  // Another gate's card (an old one): refused, nothing clicked.
  const old = world(ROWS["wait:approve"], () => null);
  const h = await handleUserEvent("chat-1", press({ intent: "approve", gateId: "g-old", pageSig: "0123456789abcdef" }), old.deps);
  assert.deepEqual(old.calls, []);
  assert.equal(h.ok, false);
});

test("panel spec 4: the draft card's Send is marked as the draft's press; a second press of the same card sends nothing", async () => {
  const w = world(ROWS["wait:approve"], () => null);
  const send: UserEvent = { via: "button", id: "draft:g-submit", intent: { intent: "approve", gateId: "g-submit", pageSig: "0123456789abcdef" }, draft: true };
  await handleUserEvent("chat-1", send, w.deps);
  const again = await handleUserEvent("chat-1", send, w.deps);
  assert.deepEqual(w.calls, [["approveClick", "run-1", "g-submit", undefined, { pageSig: "0123456789abcdef", draft: true }]], "sent once");
  assert.equal(again.ok, false);
});

test("panel spec 3 + 4: a chip or reaction (they arrive as the user's words) never approves or sends", async () => {
  for (const text of ["yes", "send it", "👍", "go ahead"]) {
    const w = world(ROWS["wait:approve"], () => ({ intent: "approve" }));
    await handleUserEvent("chat-1", say(text), w.deps);
    assert.ok(!w.calls.some((c) => c[0] === "approveClick"), text);
  }
});
