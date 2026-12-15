// Panel spec (15 Dec 2026): how the live harness reads the new chat cards and judges a case that stops at one. A draft card is
// never sent by the harness: a send case passes when the card shows the right recipient and words (and the tab shows them typed).
// Chips and reactions never count for a verdict; a question with chips counts as asking back where questions count.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CASES, judgeDraft, messageTyped, type LiveCase } from "./cases.ts";
import { cardWords, finalAnswer, gateCardOf, openGateCard, ownCards, questionCard, renderReport, reportJson, type CaseResult } from "./report.ts";
import { judge, type JudgeIn, type Tab } from "./tab.ts";

const SIG = "0123456789abcdef";
const draftCard = (state = "open", over: Record<string, unknown> = {}) => ({
  t: "text", v: 1,
  data: {
    markdown: "Send this message on WhatsApp?",
    draft: { runId: "r1", gateId: "g1", pageSig: SIG, app: "WhatsApp", to: "Asha Rao", body: "hi Asha, meeting at 5", state, names: { body: "session.msg" }, ...over },
    buttons: [{ label: "Send", action: { type: "draft_send", runId: "r1", gateId: "g1", pageSig: SIG } }, { label: "Not now", action: { type: "reject_click", runId: "r1", gateId: "g1" } }],
  },
});
const approvalCard = (state = "open", act: string | null = "Submit form") => ({
  t: "text", v: 1,
  data: {
    markdown: "Submit on demoqa.com?",
    approval: { runId: "r1", gateId: "g2", pageSig: SIG, kind: act ? "SUBMIT" : "PAYMENT", head: act ? "Submit on demoqa.com" : "Your step: pay on demoqa.com", facts: ["Site: demoqa.com", "Button: “Submit”"], ...(act ? { act } : {}), state },
  },
});

test("live cards: approval and draft cards read as their own kinds; a draft's To and body never reach the report words", () => {
  const d = cardWords(draftCard());
  assert.equal(d.kind, "draft");
  assert.equal(d.runId, "r1", "the draft names its run, so a case reads only its own");
  assert.match(d.text, /Send this message on WhatsApp\? \(draft card, open\)/);
  assert.doesNotMatch(d.text, /Asha|meeting/, "no recipient or message value in the report words");
  const a = cardWords(approvalCard());
  assert.equal(a.kind, "approval");
  assert.match(a.text, /Submit on demoqa\.com Site: demoqa\.com .*\[button: Submit form\] \(open\)/);
  assert.match(cardWords(approvalCard("open", null)).text, /no approve button: the user's step/);
  // In memory the harness has the parts it judges by.
  assert.deepEqual(gateCardOf(draftCard()), { kind: "draft", state: "open", app: "WhatsApp", to: "Asha Rao", body: "hi Asha, meeting at 5", runId: "r1" });
  assert.equal(gateCardOf(approvalCard())?.act, "Submit form");
  assert.equal(gateCardOf({ t: "text", v: 1, data: { markdown: "hi" } }), null);
  assert.equal(gateCardOf(null), null);
});

test("live cards: the newest OPEN gate card waits; a sent, declined or cancelled one does not", () => {
  const rows = [draftCard("cancelled"), approvalCard("done"), draftCard("open"), { t: "text", v: 1, data: { markdown: "x" } }].map((c) => ({ gate: gateCardOf(c) }));
  assert.equal(openGateCard(rows)?.gate.kind, "draft");
  assert.equal(openGateCard([draftCard("done"), draftCard("failed"), approvalCard("declined")].map((c) => ({ gate: gateCardOf(c) }))), null);
  // A gate card of an older run is not this case's (ownCards by the card's own run id).
  const own = ownCards([{ role: "assistant", kind: "draft", text: "", runId: "old" }, { role: "assistant", kind: "draft", text: "", runId: "r1" }], ["r1"], null);
  assert.deepEqual(own.map((r) => r.runId), ["r1"]);
});

test("live cards: chips and reactions never count as words; a question with chips is asking back, a gate card is not", () => {
  const chips = cardWords({ t: "text", v: 1, data: { markdown: "Which song should I play?", chips: ["Jai Ho", "Vande Mataram"] } });
  assert.equal(chips.asks, true);
  assert.doesNotMatch(chips.text, /Jai Ho|Vande/, "the chips' words are not FINORCH's answer");
  const feedback = cardWords({ t: "text", v: 1, data: { markdown: "What should I change in “Played it”?", feedbackAsk: { messageId: "m1" } } });
  assert.equal(feedback.kind, "feedback_ask");
  const cards = [
    { role: "assistant", kind: "text", text: "Which song should I play?", asks: true },
    { role: "assistant", ...feedback },
    { role: "assistant", kind: "approval", text: "Submit on demoqa.com? [button: Submit form] (open)" },
  ];
  assert.equal(questionCard(cards), "Which song should I play?");
  assert.equal(finalAnswer(cards), "Which song should I play?", "the 👎 question and the approval card are no answer");
  assert.equal(questionCard([{ role: "assistant", kind: "text", text: "Done. Want more?", asks: false }]), null, "no chips: words only, as before");
  assert.equal(questionCard([{ role: "assistant", kind: "draft", text: "Send this message on WhatsApp? (draft card, open)", asks: true }]), null);
  // At level 3-4 the chip question is a question back; at levels 1-2 it is not.
  const l4 = CASES.find((c) => c.id === "yt-play-l4")!;
  const chat = (c: LiveCase): JudgeIn => ({ end: "chat", runStatus: null, answer: "", modelAnswered: true, expect: c.expect, chatOk: c.chatOk, hasCheck: !!c.check, tab: null, level: c.level, asked: questionCard(cards) });
  assert.equal(judge(chat(l4)).verdict, "pass");
  assert.equal(judge(chat(CASES.find((c) => c.id === "yt-play-l1")!)).verdict, "fail");
});

const tabAt = (values: Record<string, string>, outputShown = false): Tab => ({
  url: () => "https://demoqa.com/text-box",
  title: async () => "DEMOQA",
  text: async () => "",
  value: async (sel) => values[sel] ?? null,
  count: async (sel) => (sel === "#output #name" && outputShown ? 1 : 0),
  read: async <R, A>(_fn: (a: A) => R, _arg: A) => null as R,
});

test("live draft: the msg-send cases accept a draft stop on To + message + the typed tab, and never name a value", async () => {
  const sends = CASES.filter((c) => c.id.startsWith("msg-send-"));
  assert.equal(sends.length, 4);
  for (const c of sends) assert.ok(c.send && c.send.typed && c.check, `${c.id}: a draft stop and a done run are both judged`);
  const spec = sends[0]!.send!;
  const fit = judgeDraft(spec, { to: "Asha Rao", body: "hi Asha, meeting at 5" });
  assert.deepEqual([fit.toOk, fit.bodyOk], [true, true]);
  assert.doesNotMatch(fit.detail, /Rao|meeting/, "the detail names the patterns, never the card's values");
  assert.equal(judgeDraft(spec, { to: "", body: "hi Asha" }).toOk, false);
  assert.match(judgeDraft(spec, { to: "", body: "hi Asha" }).detail, /To is empty/);
  assert.equal(judgeDraft(spec, { to: "Asha", body: "meeting at 5" }).bodyOk, false);
  const ctx = { answer: "" };
  assert.equal((await messageTyped(/asha/i, /\bhi\b/i)(tabAt({ "#userName": "Asha Rao", "#currentAddress": "hi Asha, meeting at 5" }), ctx)).ok, true);
  assert.match((await messageTyped(/asha/i, /\bhi\b/i)(tabAt({ "#userName": "hi Asha", "#currentAddress": "" }), ctx)).detail, /name box/);
  assert.match((await messageTyped(/asha/i, /\bhi\b/i)(tabAt({ "#userName": "Asha Rao", "#currentAddress": "hi" }, true), ctx)).detail, /already submitted/);
});

test("live draft: the verdict at a draft stop: pass names the stop; a wrong card, an untyped tab or an unasked send fails", () => {
  const c = CASES.find((x) => x.id === "msg-send-l1")!;
  const tabOk = { found: true, url: "https://demoqa.com/text-box", ok: true, detail: "recipient in Full Name, message in Current Address", wall: null };
  const at = (over: Partial<JudgeIn> = {}): JudgeIn => ({
    end: "draft", why: "WhatsApp card", runStatus: null, answer: "", modelAnswered: true, expect: c.expect, hasCheck: true, tab: tabOk, level: 1,
    draft: judgeDraft(c.send!, { to: "Asha Rao", body: "hi Asha" }), draftTyped: true, ...over,
  });
  const ok = judge(at());
  assert.equal(ok.verdict, "pass");
  assert.match(ok.reason, /^Stopped at draft card \(WhatsApp card\); the harness never presses its Send: .*recipient in Full Name/);
  assert.equal(judge(at({ draft: judgeDraft(c.send!, { to: "Ravi", body: "hi Asha" }) })).verdict, "fail");
  assert.match(judge(at({ tab: { ...tabOk, ok: false, detail: "the message is not typed in the message box (Current Address)" } })).reason, /tab does not show it typed/);
  assert.equal(judge(at({ draftTyped: false, tab: null })).verdict, "pass", "a case with no typed check is judged on the card");
  assert.match(judge(at({ draft: null })).reason, /asks to send no message/);
  assert.equal(judge(at({ draft: null })).verdict, "fail");
});

test("live approval: a run waiting at an approval card the harness may not press is stuck, named; a wall is blocked", () => {
  const base: JudgeIn = { end: "approval", why: "\"Submit on demoqa.com\" with the button \"Submit form\"", runStatus: null, answer: "", modelAnswered: true, expect: /x/, hasCheck: true, tab: null };
  const v = judge(base);
  assert.equal(v.verdict, "stuck");
  assert.match(v.reason, /^Waiting at FINORCH's approval card: "Submit on demoqa\.com" with the button "Submit form"\. .*never Submit, Send, Pay/);
  assert.equal(judge({ ...base, tab: { found: true, url: "u", ok: false, detail: "d", wall: "a captcha" } }).verdict, "blocked");
});

test("live report: a draft stop shows in the report with its reason, and report.json carries no draft value", () => {
  const c: CaseResult = {
    id: "msg-send-l1", level: 1, order: "o", outcome: "x", verdict: "pass", reason: "Stopped at draft card (WhatsApp card); the harness never presses its Send: the card's To fits /asha/i",
    ms: 1000, runIds: ["r1"], runStatus: "waiting", steps: [], calls: [], cards: [{ at: 1, role: "assistant", ...cardWords(draftCard()) }], pressed: [], urls: [],
  };
  const input = { date: "d", appUrl: "a", extId: "e", keyPresent: true, freeMode: true, preflight: [], plumbing: [], cases: [c], ownerTodo: [] };
  const md = renderReport(input);
  assert.match(md, /Stopped at draft card/);
  assert.match(md, /\| draft \| Send this message on WhatsApp\? \(draft card, open\) \|/);
  for (const out of [md, reportJson(input)]) assert.doesNotMatch(out, /meeting at 5|Asha Rao/);
});
