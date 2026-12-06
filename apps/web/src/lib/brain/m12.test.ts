// M12 (Claude Code agent parity), lane brain: J2 live plan, J7 side task, J8 ask_choice, J9 memory.
// Owner: "exactly like a Claude Code agent doing browser automation; mid-chat I can ask for something else and it does
// it, and learns." FAKE model only (no API, no DB): the code around the brain is what is tested.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPrompt, render, scanPii } from "@orchesh/ai-proxy";
import { renderToStaticMarkup } from "react-dom/server";
import { parseTemplate } from "../../components/templates/parse";
import { REGISTRY } from "../../components/templates/registry";
import { zTemplateAction } from "../../components/templates/actions";
import { brainChat, type ChatDeps, type Think } from "./brain";
import { brainVars, stateText, type BrainFacts, type BrainRun } from "./context";
import { planCard, replacePlan, tickPlan, type PlanItem } from "./plan";
import { ruleUseLine, rulesToSay } from "./rule-use";
import { scrubSummary, summarizeChat, summaryDue, summaryTool, summaryVars, SUMMARY_EVERY } from "./summary";
import { brainTool, choiceCard, runBrainTools, zBrainOut, type BrainCall, type BrainHands, type BrainOut } from "./tools";

const RUN = "0190a000-0000-7000-8000-000000000031";
const PAN = "ABCDE1234F";
const OTP = "482913";

type Log = { hands: string[]; replies: { text: string; by: string }[]; prompts: Record<string, string>[] };
const newLog = (): Log => ({ hands: [], replies: [], prompts: [] });

const hands = (log: Log, o: { startOk?: boolean } = {}): BrainHands => ({
  start: async (g, x) => { log.hands.push(`start${x?.side ? "(side)" : ""}:${g}`); return { ok: o.startOk ?? true }; },
  steer: async (g) => { log.hands.push(`steer:${g}`); return { ok: true }; },
  askValue: async (v) => { log.hands.push(`ask_value:${v.name}`); return { ok: true }; },
  control: async (a) => { log.hands.push(a); return { ok: true }; },
  remember: async (r) => { log.hands.push(`remember:${r}`); return { ok: true }; },
  plan: async (items) => { log.hands.push(`plan:${items.join("|")}`); return { ok: true }; },
  askChoice: async (c) => { log.hands.push(`choice:${c.question}?${c.options.join("|")}`); return { ok: true }; },
});

// ── J2: the live plan ───────────────────────────────────────────────────────────────────────────────────────────

test("J2 plan tool: 2-8 short value-blind items; it runs after start in the same reply (the run must exist)", async () => {
  const log = newLog();
  const calls: BrainCall[] = [{ name: "plan", items: [" Open WhatsApp ", "Search chinnu", "Open the chat", "Type hi"] }, { name: "start", goal: "msg hi to chinnu" }];
  const r = await runBrainTools(calls, hands(log), { runOpen: false });
  assert.deepEqual(log.hands, ["start:msg hi to chinnu", "plan:Open WhatsApp|Search chinnu|Open the chat|Type hi"]);
  assert.deepEqual(r.map((x) => [x.name, x.ok]), [["start", true], ["plan", true]]);
});

test("J2 plan tool: one item, nine items, or an item with a PAN / OTP shape: no plan card, an honest note", async () => {
  for (const items of [["only one"], Array.from({ length: 9 }, (_, i) => `step ${i}`), ["Open the portal", `Type PAN ${PAN}`], ["Log in", `enter otp ${OTP}`], ["Log in", "password is Tiger@123"]]) {
    const log = newLog();
    const r = await runBrainTools([{ name: "plan", items }], hands(log), { runOpen: true });
    assert.equal(r[0]!.ok, false, items.join(","));
    assert.ok(r[0]!.note, "a note says why");
    assert.deepEqual(log.hands, []);
  }
  // Empty and repeated items are dropped first; long items are cut (80 chars).
  const log = newLog();
  await runBrainTools([{ name: "plan", items: ["Open the site", "", "open the site", "x".repeat(120)] }], hands(log), { runOpen: true });
  assert.equal(log.hands.length, 1);
  assert.equal(log.hands[0]!.split("|")[1]!.length, 80);
});

test("J2 plan card: {t:'plan', v:1, data:{runId, items:[{text, done}]}} is code only and renders as a plain checklist", () => {
  const card = planCard(RUN, [{ text: "Open WhatsApp", done: true }, { text: "Search chinnu", done: false }]);
  assert.deepEqual(card, { t: "plan", v: 1, data: { runId: RUN, items: [{ text: "Open WhatsApp", done: true }, { text: "Search chinnu", done: false }] } });
  assert.equal(parseTemplate(card).ok, true);
  assert.equal(parseTemplate(card, { from: "ai" }).ok, false, "the AI never sends a plan card itself");
  assert.equal(parseTemplate({ ...card, data: { runId: RUN, items: [] } }).ok, false);
  const html = renderToStaticMarkup(REGISTRY.plan.versions[1]!.render(card.data, () => {})!);
  assert.match(html, /<ul[^>]*class="[^"]*tpl-plan/);
  assert.match(html, /✓/);
  assert.match(html, /☐/);
  assert.match(html, /is-done/);
  assert.doesNotMatch(html, /well|card|<h\d|tpl-title|<button/, "no box, no title, no button");
});

test("J2 tick: the step's words pick the open item; no match ticks the next open one; never the last item before done", () => {
  const items: PlanItem[] = ["Open WhatsApp", "Search chinnu", "Open the chat", "Type hi"].map((text) => ({ text, done: false }));
  let p = tickPlan(items, { kind: "step", intent: "open web.whatsapp.com" })!;
  assert.deepEqual(p.map((i) => i.done), [true, false, false, false]);
  p = tickPlan(p, { kind: "step", intent: "type [session.contact] in the search box" })!;
  assert.deepEqual(p.map((i) => i.done), [true, true, false, false], "'search' matches item 2 (the session tag is not a word)");
  p = tickPlan(p, { kind: "step", intent: "press the green thing" })!;
  assert.deepEqual(p.map((i) => i.done), [true, true, true, false], "no match: the next open item");
  assert.equal(tickPlan(p, { kind: "step", intent: "scroll down" }), null, "the last open item waits for a match or the end");
  p = tickPlan(p, { kind: "step", intent: "type hi in the message box" })!;
  assert.deepEqual(p.map((i) => i.done), [true, true, true, true]);
  assert.equal(tickPlan(p, { kind: "step", intent: "anything" }), null, "nothing open: no change");
  const end = tickPlan(items, { kind: "done" })!;
  assert.ok(end.every((i) => i.done), "run done ticks every item");
});

test("J2 tick: the best match wins over an earlier weaker one, ties go to the earlier item", () => {
  const items: PlanItem[] = ["Open the GST portal", "Fill the trade name", "Fill the PAN field", "Submit"].map((text) => ({ text, done: false }));
  const p = tickPlan(items, { kind: "step", intent: "type [session.pan] in the PAN field" })!;
  assert.deepEqual(p.map((i) => i.done), [false, false, true, false]);
  const q = tickPlan(items, { kind: "step", intent: "fill something" })!;
  assert.deepEqual(q.map((i) => i.done), [false, true, false, false]);
});

test("J2 a new plan call replaces the items in place; an item with the same words keeps its tick", () => {
  const old: PlanItem[] = [{ text: "Open WhatsApp", done: true }, { text: "Search chinnu", done: false }];
  assert.deepEqual(replacePlan(old, ["open whatsapp", "Search the name chinnu", "Type hi"]), [
    { text: "open whatsapp", done: true }, { text: "Search the name chinnu", done: false }, { text: "Type hi", done: false },
  ]);
  assert.deepEqual(replacePlan(null, ["A b", "C d"]), [{ text: "A b", done: false }, { text: "C d", done: false }]);
});

test("J2 brain: the first message says the plan, then start, then the plan card (reply stored first)", async () => {
  const order: string[] = [];
  const log = newLog();
  const out: BrainOut = { reply: "On it.", tools: [{ name: "plan", items: ["Open WhatsApp", "Search chinnu", "Type hi"] }, { name: "start", goal: "msg hi to chinnu" }] };
  const h = hands(log);
  const d = chatDeps(log, null, out, { first: true, hands: { ...h, start: async (g, x) => { order.push("start"); return h.start(g, x); }, plan: async (i) => { order.push("plan"); return h.plan(i); } } });
  const append = d.appendReply;
  d.appendReply = async (t, x) => { order.push("reply"); await append(t, x); };
  await brainChat("msg hi to chinnu on whatsapp", d);
  assert.deepEqual(order, ["reply", "start", "plan"]);
});

// ── J7: side task ───────────────────────────────────────────────────────────────────────────────────────────────

test("J7 start while a run is open = a side task: the hands park the run and start the new one", async () => {
  const log = newLog();
  const r = await runBrainTools([{ name: "start", goal: "check my email first" }], hands(log), { runOpen: true });
  assert.deepEqual(log.hands, ["start(side):check my email first"]);
  assert.equal(r[0]!.ok, true);
});

test("J7 only one parked run per chat: a second side task is refused with a note; no park", async () => {
  const log = newLog();
  const r = await runBrainTools([{ name: "start", goal: "and also check my bank" }], hands(log), { runOpen: true, parked: true });
  assert.equal(r[0]!.ok, false);
  assert.match(r[0]!.note!, /parked|side task/i);
  assert.deepEqual(log.hands, []);
});

test("J7 resume with no open run but a parked one: control(resume) runs (back to the parked task)", async () => {
  const log = newLog();
  const r = await runBrainTools([{ name: "resume" }], hands(log), { runOpen: false, parked: true });
  assert.deepEqual(log.hands, ["resume"]);
  assert.equal(r[0]!.ok, true);
  const log2 = newLog();
  const r2 = await runBrainTools([{ name: "pause" }], hands(log2), { runOpen: false, parked: true });
  assert.equal(r2[0]!.ok, false, "pause / stop still need an open run");
});

test("J7 context: the brain sees the parked task by name (value-blind) and is told to offer going back", () => {
  const side: BrainRun = { status: "running", mode: "training", done: [] };
  const f: BrainFacts = { turns: [], goal: "check my email", site: "mail.example.com", run: side, rules: [], parked: `GST registration for PAN ${PAN}` };
  const s = stateText(f);
  assert.match(s, /parked/i);
  assert.match(s, /GST registration/);
  assert.ok(!s.includes(PAN));
});

// ── J8: ask_choice ──────────────────────────────────────────────────────────────────────────────────────────────

test("J8 ask_choice: 2-4 options become code-built `say` buttons; 'Or type your answer.' is a sentence, not a button", async () => {
  const log = newLog();
  const r = await runBrainTools([{ name: "ask_choice", question: "Two chats match chinnu. Which one?", options: ["Chinnu Home", "Chinnu Office"] }], hands(log), { runOpen: true });
  assert.equal(r[0]!.ok, true);
  assert.deepEqual(log.hands, ["choice:Two chats match chinnu. Which one??Chinnu Home|Chinnu Office"]);
  const card = choiceCard("Two chats match chinnu. Which one?", ["Chinnu Home", "Chinnu Office"]);
  assert.equal(card.t, "text");
  const data = card.data as { markdown: string; buttons: { label: string; action: unknown }[] };
  assert.match(data.markdown, /Which one\?\n\nOr type your answer\.$/);
  assert.deepEqual(data.buttons.map((b) => b.action), [{ type: "say", text: "Chinnu Home" }, { type: "say", text: "Chinnu Office" }]);
  assert.equal(parseTemplate(card).ok, true);
  const html = renderToStaticMarkup(REGISTRY.text.versions[1]!.render(card.data, () => {})!);
  assert.doesNotMatch(html, /Or type your answer\.<\/button>/);
  assert.doesNotMatch(html, /btn--primary|tpl-btn--primary/, "no option looks like the default answer");
  const four = choiceCard("Which?", ["a1", "b2", "c3", "d4"]);
  assert.equal(parseTemplate(four).ok, true, "4 options fit");
});

test("J8 ask_choice: an option or question with a value / PII shape, one option, five options, or a secret ask: dropped", async () => {
  const bad: BrainCall[] = [
    { name: "ask_choice", question: "Which PAN?", options: [PAN, "the other one"] },
    { name: "ask_choice", question: "Which one?", options: ["call 9876543210", "skip"] },
    { name: "ask_choice", question: "Which one?", options: ["only"] },
    { name: "ask_choice", question: "Which one?", options: ["a", "b", "c", "d", "e"] },
    { name: "ask_choice", question: "Type your OTP here: which one?", options: ["sent", "not yet"] },
    { name: "ask_choice", question: `Use ${OTP}?`, options: ["yes", "no"] },
  ];
  for (const c of bad) {
    const log = newLog();
    const r = await runBrainTools([c], hands(log), { runOpen: true });
    assert.equal(r[0]!.ok, false, JSON.stringify(c));
    assert.deepEqual(log.hands, []);
  }
});

test("J8 `say` action: a template action with the option text (checked like a typed order: 1-400 chars)", () => {
  assert.equal(zTemplateAction.safeParse({ type: "say", text: "Chinnu Home" }).success, true);
  assert.equal(zTemplateAction.safeParse({ type: "say", text: "" }).success, false);
  assert.equal(zTemplateAction.safeParse({ type: "say", text: "x".repeat(401) }).success, false);
  assert.equal(zTemplateAction.safeParse({ type: "say", text: "hi", extra: 1 }).success, false);
});

test("J8/J2 tool schema: plan and ask_choice are in brain_reply (code-checked again), 2 tools max stays", () => {
  const names = (brainTool.input_schema as { properties: { tools: { items: { properties: { name: { enum: string[] } } } } } }).properties.tools.items.properties.name.enum;
  assert.ok(names.includes("plan") && names.includes("ask_choice"));
  assert.equal(zBrainOut.safeParse({ reply: "ok", tools: [{ name: "plan", items: ["a b", "c d"] }, { name: "start", goal: "x" }] }).success, true);
  assert.equal(zBrainOut.safeParse({ reply: "ok", tools: [{ name: "ask_choice", question: "q?", options: ["a", "b"] }] }).success, true);
});

// ── J9: memory ──────────────────────────────────────────────────────────────────────────────────────────────────

test("J9 summaryDue: nothing until 8 new turns are older than the last 12; then one call for those turns", () => {
  assert.equal(summaryDue(12, 0), null);
  assert.equal(summaryDue(12 + SUMMARY_EVERY - 1, 0), null);
  assert.deepEqual(summaryDue(12 + SUMMARY_EVERY, 0), { from: 0, to: SUMMARY_EVERY });
  assert.equal(summaryDue(12 + 15, 8), null, "7 new old turns: not yet");
  assert.deepEqual(summaryDue(12 + 16, 8), { from: 8, to: 16 });
  assert.deepEqual(summaryDue(12 + 200, 0), { from: 160, to: 200 }, "a long backlog: the newest 40 old turns only");
});

test("J9 summary input is value-blind (old turns pass the same scrub as <chat>); output scrubbed again", () => {
  const turns = [
    { role: "user" as const, text: "file GST for my shop" },
    { role: "user" as const, text: `my pan ${PAN}` },
    { role: "user" as const, text: `otp is ${OTP}` },
    { role: "user" as const, text: "sunshine2" },
    { role: "assistant" as const, text: "I opened the portal." },
  ];
  const vars = summaryVars("Earlier: the user asked about WhatsApp.", turns);
  const text = JSON.stringify(vars);
  assert.ok(!text.includes(PAN) && !text.includes(OTP) && !text.includes("sunshine2"));
  assert.match(vars.chat!, /file GST for my shop/);
  const { system, user } = render(loadPrompt("chat-summary", summaryTool), vars);
  assert.deepEqual(scanPii([[...system, ...user].map((b) => b.text).join("\n")]), []);
  assert.equal(scrubSummary(`User filed GST. PAN ${PAN} was used. password is Tiger@123`), "User filed GST. PAN [hidden] was used.");
});

test("J9 summarizeChat: one call when due, stores the scrubbed summary and the new mark; none when not due or on error", async () => {
  const saved: { summary: string; upto: number }[] = [];
  let calls = 0;
  const turns = Array.from({ length: 30 }, (_, i) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", text: `turn ${i}` }));
  const steps = (total: number, upto: number, fail = false) => ({
    read: async () => ({ total, upto, prev: null, turns: async (from: number, to: number) => turns.slice(from, to) }),
    think: async (vars: Record<string, string>) => {
      calls++;
      if (fail) throw new Error("down");
      assert.match(vars.chat!, /turn 0/);
      return `The user asked for many things. PAN ${PAN}.`;
    },
    save: async (summary: string, upto: number) => { saved.push({ summary, upto }); },
  });
  assert.equal(await summarizeChat(steps(12 + 7, 0)), false);
  assert.equal(calls, 0);
  assert.equal(await summarizeChat(steps(12 + 8, 0)), true);
  assert.deepEqual(saved, [{ summary: "The user asked for many things. PAN [hidden].", upto: 8 }]);
  await assert.rejects(summarizeChat(steps(12 + 16, 8, true)));
  assert.equal(saved.length, 1, "nothing stored on a failed call");
});

test("J9 brain context: the stored summary goes in a <summary> slot, scrubbed again", () => {
  const f: BrainFacts = { turns: [], goal: null, site: null, run: null, rules: [], summary: `The user filed GST.\nThe PAN ${PAN} was used.` };
  const v = brainVars(f, "hi");
  assert.match(v.summary!, /The user filed GST/);
  assert.ok(!v.summary!.includes(PAN));
  assert.equal(brainVars({ ...f, summary: null }, "hi").summary, "(none)");
  const p = loadPrompt("brain", brainTool);
  assert.match([p.stable, ...p.dynamic].join("\n"), /\{\{summary\}\}/);
});

test("J9 'using your rule': each approved rule is said once per run, never twice", () => {
  const rules = [{ id: "r1", text: "On WhatsApp, search the name before opening a chat." }, { id: "r2", text: "Use the new GST portal." }];
  const said = new Set<string>();
  const first = rulesToSay(rules, said);
  assert.deepEqual(first.map((r) => r.id), ["r1", "r2"]);
  assert.equal(ruleUseLine(first.slice(0, 1)), "using your rule: On WhatsApp, search the name before opening a chat.");
  assert.equal(ruleUseLine(first), "using your rules: On WhatsApp, search the name before opening a chat.; Use the new GST portal.");
  for (const r of first) said.add(r.id);
  assert.deepEqual(rulesToSay(rules, said), []);
  assert.deepEqual(rulesToSay([...rules, { id: "r3", text: "Taught mid-run." }], said).map((r) => r.id), ["r3"]);
});

// ── helpers ─────────────────────────────────────────────────────────────────────────────────────────────────────

function chatDeps(log: Log, run: BrainRun | null, out: BrainOut, o: { first?: boolean; hands?: BrainHands } = {}): ChatDeps<string> {
  const think: Think = async (vars) => { log.prompts.push(vars); return { out: zBrainOut.parse(out), tok: 7 }; };
  return {
    done: async () => null,
    answer: async () => null,
    teach: async () => null,
    facts: async () => ({ facts: { turns: [], goal: null, site: null, run, rules: [] }, first: o.first ?? false }),
    saveValues: async () => [],
    appendUser: async () => {},
    appendReply: async (text, x) => { log.replies.push({ text, by: x.by }); },
    think,
    hands: o.hands ?? hands(log),
  };
}
