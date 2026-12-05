// M10 I1 / I2 / I4 / I8 (owner, 6 Dec 2026 04:46: "I feel like I'm talking to a bot which never understands me").
// The owner's real messages as fixtures, a FAKE model (no API, no DB): each message gets exactly one reply, no canned
// refusal, the right tool runs, and the prompt never holds a session value, a PAN-like or an OTP-like text (R2/R3).
import assert from "node:assert/strict";
import { test } from "node:test";
import { AiError, scanPii } from "@orchesh/ai-proxy";
import { loadPrompt, render } from "@orchesh/ai-proxy";
import {
  brainChat, brainSentence, SECRET_NOT_KEPT, THINK_FAILED, THINK_FAILED_IDLE, THINK_FAILED_START, type ChatDeps, type Think,
} from "./brain";
import { blind, brainVars, cardLine, HIDDEN_SECRET, typedValues, type BrainFacts, type BrainRun } from "./context";
import { brainTool, runBrainTools, zBrainOut, type BrainCall, type BrainHands, type BrainOut } from "./tools";

const CANNED = [/did not pass your words on/i, /is still working, so/i, /Wait for it, or stop it on its card/i];
const PAN = "ABCDE1234F";
const OTP = "482913";
/** A value stored in the session (fake bind-hash check): the brain must never see it. */
const STORED = "Rahul Verma";
const isValue = (w: string) => w.trim().toLowerCase() === STORED.toLowerCase();

const running: BrainRun = { status: "running", mode: "training", phase: "explore", done: ["open web.whatsapp.com", "type [session.contact] in the search box"], current: "open the chat chinnu" };
const review: BrainRun = {
  status: "waiting_human", mode: "training", phase: "stuck", done: ["open web.whatsapp.com", "search chinnu", "open the chat chinnu"],
  waitingFor: { kind: "stuck", intent: "check the opened chat" },
};

const facts = (run: BrainRun | null, more: Partial<BrainFacts> = {}): BrainFacts => ({
  turns: [
    { role: "user", text: "msg hi to chinnu on whatsapp" },
    { role: "assistant", text: "On it. I open WhatsApp, search chinnu, open the chat and type hi. You press Send." },
    // Old turns that must be blinded: a PAN, an OTP, a stored value.
    { role: "user", text: `my old pan ${PAN}` },
    { role: "user", text: `otp is ${OTP}` },
    { role: "assistant", text: `I typed for ${STORED}` },
  ],
  goal: run ? "msg hi to chinnu on whatsapp" : null,
  site: run ? "web.whatsapp.com" : null,
  run,
  rules: ["On WhatsApp, search the name before opening a chat."],
  ...more,
});

type Log = { users: { text: string; order: boolean }[]; replies: { text: string; by: string; buttons?: unknown }[]; hands: string[]; saved: string[]; values: string[]; prompts: Record<string, string>[] };

/** Fake model: returns `out` and records every vars object it was given. */
const fakeThink = (log: Log, out: BrainOut | Error): Think => async (vars) => {
  log.prompts.push(vars);
  if (out instanceof Error) throw out;
  return { out: zBrainOut.parse(out), tok: 42 };
};

const fakeHands = (log: Log): BrainHands => ({
  start: async (g) => { log.hands.push(`start:${g}`); return { ok: true }; },
  steer: async (g) => { log.hands.push(`steer:${g}`); return { ok: true }; },
  askValue: async (v) => { log.hands.push(`ask_value:${v.name}`); return { ok: true }; },
  control: async (a) => { log.hands.push(a); return { ok: true, buttons: a === "pause" ? [{ label: "stop", action: { type: "run_stop", runId: "0190a000-0000-7000-8000-000000000001" } }] : [] }; },
  remember: async (r) => { log.hands.push(`remember:${r}`); return { ok: true }; },
});

function deps(run: BrainRun | null, out: BrainOut | Error, o: { first?: boolean; done?: boolean; answer?: boolean } = {}) {
  const log: Log = { users: [], replies: [], hands: [], saved: [], values: [], prompts: [] };
  const d: ChatDeps<string> = {
    done: async () => (o.done ? "done-path" : null),
    answer: async () => (o.answer ? "answer-path" : null),
    teach: async () => null,
    facts: async () => ({ facts: facts(run), isValue, first: o.first ?? false }),
    saveValues: async (found) => { log.values.push(...found.map((f) => f.value)); log.saved.push(...found.map((f) => f.name)); return found.map((f) => f.name); },
    appendUser: async (text, x) => { log.users.push({ text, order: x.order }); },
    appendReply: async (text, x) => { log.replies.push({ text, by: x.by, ...(x.buttons ? { buttons: x.buttons } : {}) }); },
    think: fakeThink(log, out),
    hands: fakeHands(log),
  };
  return { d, log };
}

/** The full request text the model would get (system + user blocks), as call() renders it. */
const promptText = (vars: Record<string, string>) => {
  const { system, user } = render(loadPrompt("brain", brainTool), vars);
  return [...system, ...user].map((b) => b.text).join("\n");
};

/** R2/R3: no PAN, no OTP, no stored value, no PII shape anywhere in the rendered prompt. */
function assertBlind(vars: Record<string, string>) {
  const text = promptText(vars);
  assert.ok(!text.includes(PAN), "no PAN");
  assert.ok(!text.includes(OTP), "no OTP");
  assert.ok(!text.toLowerCase().includes(STORED.toLowerCase()), "no stored session value");
  assert.deepEqual(scanPii([text]), [], "no PII shape");
}

const noCanned = (s: string) => CANNED.forEach((re) => assert.doesNotMatch(s, re));

test("brain prompt loads, has the variable slots, and its tool is brain_reply", () => {
  const p = loadPrompt("brain", brainTool);
  assert.equal(p.id, "brain");
  assert.equal(p.modelClass, "small");
  assert.equal(p.tool.name, "brain_reply");
  assert.doesNotMatch(p.stable, /\{\{/);
});

test('"search chinnu now" while the run works: one reply, steer runs, no canned line', async () => {
  const { d, log } = deps(running, { reply: "Okay. I will search chinnu in the search box now.", tools: [{ name: "steer", guidance: "Search chinnu in the search box now, then open that chat." }] });
  const r = await brainChat("search chinnu now", d);
  assert.equal(r.via, "brain");
  assert.equal(log.replies.length, 1);
  assert.equal(log.replies[0]!.by, "ai");
  assert.deepEqual(log.hands, ["steer:Search chinnu in the search box now, then open that chat."]);
  noCanned(log.replies[0]!.text);
  assert.match(log.prompts[0]!.message!, /search chinnu now/);
  assertBlind(log.prompts[0]!);
});

test('"just click on the chat just below the searchbar": steer with the correction', async () => {
  const { d, log } = deps(running, { reply: "Got it. I will click the first chat under the search box.", tools: [{ name: "steer", guidance: "Click the first chat under the search box." }] });
  await brainChat("just click on the chat just below the searchbar", d);
  assert.deepEqual(log.hands, ["steer:Click the first chat under the search box."]);
  assert.equal(log.replies.length, 1);
  noCanned(log.replies[0]!.text);
  assertBlind(log.prompts[0]!);
});

test('"what if chinnu is at the bottom" while waiting for the user: a real answer, never "did not pass your words on"', async () => {
  const q = "but what if you dont find chinnu in chat, what will you do, you just clicked on it coz its visible on top, what if its at bottom";
  const answer = "I don't pick by position. I search the name first, then open the chat whose name matches. If two match, I stop and ask you.";
  const { d, log } = deps(review, { reply: answer, tools: [{ name: "steer", guidance: "Always search the name first; open only the chat whose name matches. If two match, ask the user." }] });
  const r = await brainChat(q, d);
  assert.equal(r.via, "brain");
  assert.equal(log.replies.length, 1, "exactly one reply");
  assert.equal(log.replies[0]!.text, answer);
  assert.equal(log.hands.length, 1);
  assert.match(log.prompts[0]!.message!, /what if its at bottom/);
  assert.match(log.prompts[0]!.state!, /waiting for the user/);
  noCanned(log.replies[0]!.text);
  assertBlind(log.prompts[0]!);
});

test('"did it" stays on the code path: the done button, no model call', async () => {
  const { d, log } = deps(review, { reply: "x", tools: [] }, { done: true });
  const r = await brainChat("did it", d);
  assert.deepEqual(r, { via: "code", result: "done-path" });
  assert.equal(log.prompts.length, 0);
  assert.equal(log.replies.length, 0);
});

test("an answer to an open value ask stays on the code path", async () => {
  const { d, log } = deps(review, { reply: "x", tools: [] }, { answer: true });
  assert.deepEqual(await brainChat("Rahul", d), { via: "code", result: "answer-path" });
  assert.equal(log.prompts.length, 0);
});

test('"my PAN is ABCDE1234F": saved as session.pan, masked in the thread, never in the prompt', async () => {
  const { d, log } = deps(running, { reply: "Got it, I saved your PAN. I use it when the form asks.", tools: [] });
  const r = await brainChat(`my PAN is ${PAN}`, d);
  assert.deepEqual(log.saved, ["session.pan"]);
  assert.deepEqual(log.values, [PAN], "the value goes to the vault only");
  assert.equal(log.users.length, 1);
  assert.ok(!log.users[0]!.text.includes(PAN), "stored message is masked");
  assert.match(log.users[0]!.text, /saved as PAN/);
  const vars = log.prompts[0]!;
  assert.match(vars.message!, /\[session\.pan\]/);
  assert.match(vars.state!, /The user just gave: session\.pan/);
  assertBlind(vars);
  assert.ok(r.via === "brain" && r.gave.includes("session.pan"));
  assert.equal(log.replies.length, 1);
});

test("an OTP or password typed in chat is not kept, not saved, and the brain never sees it", async () => {
  const { d, log } = deps(review, { reply: "Please type the OTP in the site tab yourself; I never see it.", tools: [] });
  await brainChat(`otp is ${OTP}`, d);
  assert.deepEqual(log.saved, []);
  assert.equal(log.users[0]!.text, SECRET_NOT_KEPT);
  assert.doesNotMatch(log.prompts[0]!.message!, /482913/);
  assertBlind(log.prompts[0]!);
  assert.equal(log.replies.length, 1);
});

test("first message of a chat: the plan reply comes first, then start runs with the user's own words", async () => {
  const order: string[] = [];
  const { d, log } = deps(null, { reply: "On it. I open WhatsApp, search chinnu, open the chat and type hi. You press Send.", tools: [{ name: "start", goal: "send hi to chinnu on WhatsApp" }] }, { first: true });
  const append = d.appendReply;
  d.appendReply = async (t, x) => { order.push("reply"); await append(t, x); };
  const start = d.hands.start;
  d.hands.start = async (g) => { order.push("start"); return start(g); };
  await brainChat("msg hi to chinnu on whatsapp", d);
  assert.deepEqual(order, ["reply", "start"]);
  assert.deepEqual(log.hands, ["start:msg hi to chinnu on whatsapp"]);
  assert.equal(log.users[0]!.order, true, "the first message keeps its order mark");
  assert.equal(log.replies.length, 1);
});

test("model error: one honest line, the run goes on, no canned refusal", async () => {
  const { d, log } = deps(running, new AiError("api", "down"));
  const r = await brainChat("why so slow?", d);
  assert.equal(log.replies.length, 1);
  assert.equal(log.replies[0]!.text, THINK_FAILED);
  assert.deepEqual(log.hands, []);
  assert.ok(r.via === "brain" && r.failed);
});

test("model error on a first order: it still starts (today's path)", async () => {
  const { d, log } = deps(null, new AiError("no_key", "no key"), { first: true });
  await brainChat("msg hi to chinnu on whatsapp", d);
  assert.equal(log.replies[0]!.text, THINK_FAILED_START);
  assert.deepEqual(log.hands, ["start:msg hi to chinnu on whatsapp"]);
});

test("model error with no open run and not a first order: the idle honest line", async () => {
  const { d, log } = deps({ ...running, status: "done" }, new AiError("api", "down"));
  await brainChat("thanks", d);
  assert.equal(log.replies[0]!.text, THINK_FAILED_IDLE);
});

test("pause: the tool runs first and its [stop] button goes on the one reply", async () => {
  const { d, log } = deps(running, { reply: "Paused. Tell me when to go on.", tools: [{ name: "pause" }] });
  await brainChat("wait a sec", d);
  assert.deepEqual(log.hands, ["pause"]);
  assert.equal(log.replies.length, 1);
  assert.deepEqual((log.replies[0]!.buttons as { label: string }[]).map((b) => b.label), ["stop"]);
});

test("code checks each tool: no steer without a run, no start while one is open, no PII, a bad value name refused", async () => {
  const log: Log = { users: [], replies: [], hands: [], saved: [], values: [], prompts: [] };
  const hands = fakeHands(log);
  const calls: BrainCall[] = [{ name: "steer", guidance: "click it" }, { name: "pause" }];
  let r = await runBrainTools(calls, hands, { runOpen: false });
  assert.deepEqual(r.map((x) => x.ok), [false, false]);
  r = await runBrainTools([{ name: "start", goal: "do it" }], hands, { runOpen: true });
  assert.equal(r[0]!.ok, false);
  r = await runBrainTools([{ name: "steer", guidance: `type ${PAN}` }], hands, { runOpen: true });
  assert.equal(r[0]!.ok, false);
  r = await runBrainTools([{ name: "ask_value", value_name: "PAN number", label: "PAN" }], hands, { runOpen: true });
  assert.equal(r[0]!.ok, false);
  r = await runBrainTools([{ name: "ask_value", value_name: "session.pan", label: "PAN", why: "the form asks for it" }, { name: "remember", rule: "Search the name first." }], hands, { runOpen: true });
  assert.deepEqual(r.map((x) => x.ok), [true, true]);
  assert.deepEqual(log.hands, ["ask_value:session.pan", "remember:Search the name first."]);
});

test("the tool schema caps at 2 tool calls and a short reply", () => {
  assert.equal(zBrainOut.safeParse({ reply: "ok", tools: [{ name: "none" }, { name: "none" }, { name: "none" }] }).success, false);
  assert.equal(zBrainOut.safeParse({ reply: "", tools: [] }).success, false);
  assert.equal(zBrainOut.safeParse({ reply: "x".repeat(601), tools: [] }).success, false);
});

test("context: cards become one value-blind line each; blind hides PII, digits, secrets and stored values", () => {
  assert.equal(cardLine({ t: "missing_data", data: { items: [{ label: "PAN" }] } }), "[asked the user for: PAN]");
  assert.match(cardLine({ t: "your_turn", data: { kind: "LOGIN" } }), /LOGIN/);
  assert.equal(blind(`pan ${PAN} ok`), "pan [hidden] ok");
  assert.equal(blind(`call 9876543210`), "call [hidden]");
  assert.equal(blind("password is Tiger@123"), HIDDEN_SECRET);
  assert.match(blind(`hello ${STORED}`, isValue), /hidden/);
  assert.equal(blind("my PAN is [session.pan]"), "my PAN is [session.pan]");
});

test("context: the order's own words are not hidden as a stored value", () => {
  const v = brainVars(facts(running, { goal: `msg hi to ${STORED}` }), "go on", isValue);
  assert.match(v.state!, new RegExp(STORED));
});

test("typedValues: the vault gets the value, the thread and the brain get a mask or a name", () => {
  const t = typedValues(`my PAN is ${PAN} and mail a@b.in`);
  assert.deepEqual(t.found.map((f) => f.name), ["session.pan", "session.email"]);
  assert.equal(t.forBrain, "my PAN is [session.pan] and mail [session.email]");
  assert.ok(!t.forChat.includes(PAN) && !t.forChat.includes("a@b.in"));
});

test("I8 event: one sentence from the brain, value-blind; an AI error gives null (the card alone)", async () => {
  const log: Log = { users: [], replies: [], hands: [], saved: [], values: [], prompts: [] };
  const s = await brainSentence(facts(review, { event: "stuck" }), isValue, fakeThink(log, { reply: "I could not open the chat. Please click it in the tab, then press the button.", tools: [] }));
  assert.ok(s && s.text.startsWith("I could not"));
  assert.equal(log.prompts[0]!.event, "stuck");
  assert.equal(log.prompts[0]!.message, "(none)");
  assertBlind(log.prompts[0]!);
  assert.equal(await brainSentence(facts(review, { event: "done" }), isValue, fakeThink(log, new AiError("api", "x"))), null);
});

test("text card `buttons`: code may store up to 3 template actions; an AI card with buttons fails its check", async () => {
  const { parseTemplate } = await import("../../components/templates/parse");
  const run = "0190a000-0000-7000-8000-000000000001";
  const card = { t: "text", v: 1, data: { markdown: "Paused.", buttons: [{ label: "stop", action: { type: "run_stop", runId: run } }] } };
  assert.equal(parseTemplate(card).ok, true);
  assert.equal(parseTemplate(card, { from: "ai" }).ok, false);
  const four = { ...card, data: { ...card.data, buttons: Array.from({ length: 4 }, () => card.data.buttons[0]) } };
  assert.equal(parseTemplate(four).ok, false);
  const bad = { ...card, data: { ...card.data, buttons: [{ label: "x", action: { type: "rm_rf" } }] } };
  assert.equal(parseTemplate(bad).ok, false);
});
