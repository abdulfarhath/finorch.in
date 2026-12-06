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
import { brainVars, stateText, type BrainFacts, type BrainRun } from "./context";
import { planDoneAfter } from "./plan";
import { ruleUseLine, rulesToSay } from "./rule-use";
import { scrubSummary, summarizeChat, summaryDue, summaryTool, summaryVars, SUMMARY_EVERY } from "./summary";
import { brainTool, choiceCard, runBrainTools, zBrainOut, type BrainCall, type BrainHands } from "./tools";

const PAN = "ABCDE1234F";
const OTP = "482913";

type Log = { hands: string[]; replies: { text: string; by: string }[]; prompts: Record<string, string>[] };
const newLog = (): Log => ({ hands: [], replies: [], prompts: [] });

const hands = (log: Log, o: { startOk?: boolean } = {}): BrainHands => ({
  start: async (g, _plan, x) => { log.hands.push(`start${x?.side ? "(side)" : ""}:${g}`); return { ok: o.startOk ?? true }; },
  steer: async (g) => { log.hands.push(`steer:${g}`); return { ok: true }; },
  askValue: async (v) => { log.hands.push(`ask_value:${v.name}`); return { ok: true }; },
  control: async (a) => { log.hands.push(a); return { ok: true }; },
  remember: async (r) => { log.hands.push(`remember:${r}`); return { ok: true }; },
  askChoice: async (c) => { log.hands.push(`choice:${c.question}?${c.options.join("|")}`); return { ok: true }; },
});

// ── J2: main's live checklist (cf09ca3) + a tick for the user's own steps ────────────────────────────────────────

test("J2 planDoneAfter: a gate / user step ticks the matching open item (and every item before it)", () => {
  const plan = ["Open the GST portal", "You log in", "Fill the trade name", "You type the captcha", "You press Submit"];
  assert.equal(planDoneAfter(plan, 1, "you: login"), 2, "'log in' and 'login' are one word");
  assert.equal(planDoneAfter(plan, 2, "you: captcha"), 4, "the captcha item, and the item before it");
  assert.equal(planDoneAfter(plan, 4, "you: submit"), 5);
  assert.equal(planDoneAfter(plan, 5, "you: submit"), 5, "never past the list");
});

test("J2 planDoneAfter: no word match ticks only a next item that is the user's; never goes down", () => {
  const plan = ["Open WhatsApp", "Search chinnu", "Type hi", "You press Send"];
  assert.equal(planDoneAfter(plan, 3, "you: other"), 4, "the next item is the user's");
  assert.equal(planDoneAfter(plan, 1, "you did a step"), 1, "the next item is the AI's: no tick");
  assert.equal(planDoneAfter(["Open WhatsApp", "Search chinnu", "Type hi"], 2, "search again"), 2, "a done item never ticks again");
  assert.equal(planDoneAfter(plan, 0, "type [session.contact] in the search box"), 2, "the session tag is not a word; 'search' matches item 2");
  assert.equal(planDoneAfter([], 0, "you: login"), 0);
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

test("J8 tool schema: ask_choice is in brain_reply (code-checked again), 2 tools max stays", () => {
  const names = (brainTool.input_schema as { properties: { tools: { items: { properties: { name: { enum: string[] } } } } } }).properties.tools.items.properties.name.enum;
  assert.ok(names.includes("ask_choice") && !names.includes("plan"));
  assert.equal(zBrainOut.safeParse({ reply: "ok", tools: [{ name: "plan" }] }).success, false, "the plan is main's `steps`, not a tool");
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
