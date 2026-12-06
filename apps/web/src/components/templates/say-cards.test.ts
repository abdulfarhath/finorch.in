/**
 * M10 I7 + I4 UI (owner, 6 Dec 2026: "exactly like running an agent in Claude Code"; TASTE: small, neat, like
 * WhatsApp): cards become sentences with inline small buttons. No title bar, no table, no mono date line, no nested
 * box; at most one primary button in the thread (PrimaryOk); a value ask is a compact masked input with an eye.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { REGISTRY } from "./registry";
import { PrimaryOk } from "./ui";

const ID = "00000000-0000-4000-8000-000000000001";
const noop = () => {};
const html = (t: keyof typeof REGISTRY, data: unknown) => renderToStaticMarkup(REGISTRY[t].versions[1]!.render(data, noop)!);
const primaries = (h: string) => (h.match(/btn--primary/g) ?? []).length;

const review = {
  runId: ID,
  section: "Before you submit",
  fields: [{ key: "session.search", label: "Search" }, { key: "session.message_text", label: "Message to send (from your order)" }],
  facts: {
    runLabel: "run 1",
    site: "web.whatsapp.com",
    values: {
      "session.search": { valueMasked: "••••", source: "you", sourceNote: "you", check: { ok: true, word: "ok" } },
      "session.message_text": { valueMasked: "••••", source: "ai_ask", sourceNote: "you (asked in chat)", check: { ok: true, word: "ok" } },
    },
  },
};

test("I7: field review is one sentence + ONE primary with the hand-off word + a 'show what I typed' disclosure", () => {
  const h = html("field_review", review);
  assert.match(h, /I typed: Search ✓, Message to send ✓\. Check it in WhatsApp, then press Send\./);
  assert.equal(primaries(h), 1);
  assert.match(h, /btn--primary[^>]*>I pressed Send<\/button>/);
  assert.match(h, /<details class="tpl-more"><summary>.*show what I typed<\/summary>/);
  assert.doesNotMatch(h, /<table|<th|source|all correct/i, "no table, no source column, no old button words");
  assert.match(h, />show<\/button>/);
  assert.match(h, />edit<\/button>/);
  assert.doesNotMatch(h, /<h3/, "no title bar");
});

test("I7 / J5: your-turn: one sentence, buttons inline, no title bar", () => {
  const h = html("your_turn", { runId: ID, stepNo: 1, kind: "LOGIN", instructions: ["x"], facts: {
    runLabel: "run 1", title: "t", who: "cyan", openedAt: "2026-12-06T10:00:00.000Z", deadlineAt: null, site: "web.whatsapp.com" } });
  assert.match(h, /<p class="tpl-wrap">Scan the QR code to sign in to WhatsApp\.<\/p>/);
  assert.doesNotMatch(h, /<h3|class="note"/);
  assert.equal(primaries(h), 1);
});

test("I7: paused card: one sentence, no state chip, no mono date line, one primary", () => {
  const h = html("error", {
    code: "PAGE_CHANGED", message: "The page did not load.", canRetry: true, runId: ID,
    facts: { runLabel: "run 1", paused: true, stopped: false, stepNo: 2, stepTitle: "fill", at: "2026-12-06T10:00:00.000Z", retryCount: 0 },
  });
  assert.match(h, /Paused:<\/span> The page did not load\./);
  assert.doesNotMatch(h, /readout|tpl-state|6 dec|<h3/);
  assert.equal(primaries(h), 1);
});

test("I7: the rule-ask text card puts its buttons straight in the bubble (no wrapper box)", () => {
  const h = html("text", { markdown: "That worked. Keep your hint as a rule for web.whatsapp.com?", memory: { memoryId: ID, ask: "keep" } });
  assert.match(h, /^<article/, "no wrapper div around the sentence");
  assert.match(h, /<\/article><div class="btns tpl-acts">/);
});

test("I7: rule confirm: one sentence, no readout line, no AI-proposes chip", () => {
  const h = html("rule_confirm", { domain: "example.org", action: "send", proposal: "allow", reason: "Normal use.", sources: [],
    facts: { existingRules: [], lastCheckedAt: "2026-12-06T10:00:00.000Z" } });
  assert.match(h, /New on example\.org: “send”\. I suggest: allow\. Normal use\./);
  assert.doesNotMatch(h, /readout|terms read|tpl-state|<h3/);
});

test("I7: inside an older card (PrimaryOk false) the primary is drawn as secondary", () => {
  const node = REGISTRY.field_review.versions[1]!.render(review, noop)!;
  const h = renderToStaticMarkup(createElement(PrimaryOk.Provider, { value: false }, node));
  assert.equal(primaries(h), 0);
  assert.match(h, /btn--secondary[^>]*>I pressed Send<\/button>/);
});

test("I4: a value ask is a compact masked input with an eye toggle and [save]; the label note is not the sentence", () => {
  const h = html("missing_data", { runId: ID, items: [{ key: "session.message_text", type: "text",
    label: "Message to send. The AI needs this to go on. Saved in this session only." }] });
  assert.match(h, /I need “Message to send” to go on\./);
  assert.match(h, /<input[^>]*type="password"[^>]*placeholder="Message to send"/);
  assert.match(h, /<button[^>]*class="tpl-eye"[^>]*aria-pressed="false"[^>]*aria-label="show what you typed in Message to send"/);
  assert.match(h, /btn--primary[^>]*>save<\/button>/);
  assert.doesNotMatch(h, /<h3|save and continue/);
});

test("I4: the site pick keeps its buttons and its text input is not masked", () => {
  const h = html("missing_data", { runId: ID, items: [
    { key: "site_pick", type: "choice", label: "Where should I do this?", choices: ["Google — www.google.com"] },
    { key: "site_address", type: "text", label: "Another site: type its name or paste its address" },
  ] });
  assert.match(h, />Google — www\.google\.com<\/button>/);
  assert.doesNotMatch(h, /type="password"|tpl-eye/);
});

test("I7: a rule for the whole site says 'New site', not a star in quotes", () => {
  const h = html("rule_confirm", { domain: "example.org", action: "*", proposal: "human", reason: "No terms found.", sources: [] });
  assert.match(h, /New site: example\.org\. I suggest: you do it\. No terms found\./);
  assert.doesNotMatch(h, /“\*”/);
});

// ---- M12 J10: "what I see" ----
import { seenLine } from "./say";

test("J10 seenLine: on <page> · <control>, value-blind, site name when no heading", () => {
  assert.equal(seenLine({ page: "New GST registration", target: { role: "textbox", label: "Legal name" } }, "services.gst.gov.in"), "on New GST registration · Legal name box");
  assert.equal(seenLine({ target: { role: "button", label: "Send" } }, "web.whatsapp.com"), "on WhatsApp · Send button");
  assert.equal(seenLine({ target: { role: "button", label: "Send button" } }, "web.whatsapp.com"), "on WhatsApp · Send button");
  assert.equal(seenLine({ target: { role: "row", label: "Family group" } }, "web.whatsapp.com"), "on WhatsApp · Family group");
  assert.equal(seenLine({ target: { role: "combobox", label: "State" } }, null), "on the site · State list");
  assert.equal(seenLine({}, "web.whatsapp.com"), "on WhatsApp");
  assert.equal(seenLine(undefined, null), null);
  assert.equal(seenLine({ page: "Results for [session.q]" }, null), "on Results for");
});

const runFacts = (status: string, seen: string | null) => ({
  runLabel: "run 1", title: "t", who: "cyan", mode: "training", status,
  steps: [{ no: 1, title: "open web.whatsapp.com", method: "ai", status: "done", tokens: null }],
  totalSteps: 1, tokens: 10, elapsedSec: 5, now: status === "running" ? "search chinnu" : null, seen,
});

test("J10: a live run shows one grey 'what I see' line under its steps; an ended run does not", () => {
  const live = html("run_progress", { runId: ID, facts: runFacts("running", "on WhatsApp · Search box") });
  assert.match(live, /<p class="tpl-seen">on WhatsApp · Search box<\/p>/);
  assert.ok(live.indexOf("tpl-seen") > live.indexOf("tpl-lines"), "under the step lines");
  for (const st of ["done", "failed", "stopped"]) {
    assert.doesNotMatch(html("run_progress", { runId: ID, facts: runFacts(st, "on WhatsApp · Search box") }), /tpl-seen/, st);
  }
  assert.doesNotMatch(html("run_progress", { runId: ID, facts: runFacts("running", null) }), /tpl-seen/);
});

// ---- M12 J11: end summary ----
import { resultWords } from "./say";

const WA_DID = [
  { text: "open web.whatsapp.com", by: "ai" as const },
  { text: "search chinnu", by: "ai" as const },
  { text: "type [session.message] in the message box", by: "ai" as const },
  { text: "you: submit", by: "gate" as const, gate: "SUBMIT" },
];

test("J11 resultWords: a learning run: one sentence of what was done, code-built from the steps", () => {
  const w = resultWords({ summary: "4 steps saved.", status: "done", mode: "training", did: WA_DID, site: "web.whatsapp.com", tokens: 41200, replayTokens: 200, savedAs: null });
  assert.equal(w.line, "Done: opened WhatsApp, searched chinnu, typed in the message box, you sent it.");
  assert.equal(w.next, "Save it, and next time it runs from the script: about 200 tokens instead of 41,200.");
  assert.doesNotMatch(w.line, /session|\[/);
});

test("J11 resultWords: once saved: Saved as <name>, with about N instead of M", () => {
  const w = resultWords({ summary: "x", status: "done", mode: "training", did: WA_DID, site: "web.whatsapp.com", tokens: 41200, replayTokens: 200, savedAs: "Message chinnu" });
  assert.equal(w.next, "Saved as Message chinnu. Next time it runs from the script: about 200 tokens instead of 41,200.");
});

test("J11 resultWords: gate and user steps say what the user did; long runs are cut", () => {
  const did = [
    { text: "open services.gst.gov.in", by: "ai" as const },
    { text: "you: login", by: "gate" as const, gate: "LOGIN" },
    { text: "you: captcha", by: "gate" as const, gate: "CAPTCHA" },
    { text: "fill Legal name", by: "ai" as const },
    { text: "fill PAN", by: "ai" as const },
    { text: "click Next", by: "you" as const },
    { text: "you: submit", by: "gate" as const, gate: "SUBMIT" },
  ];
  const w = resultWords({ summary: "x", status: "done", mode: "training", did, site: "services.gst.gov.in", tokens: 900, replayTokens: 3, savedAs: null });
  assert.equal(w.line, "Done: opened the GST portal, you signed in, you typed the captcha, 3 more steps, you submitted it.");
  assert.equal(w.next, "Save it, and next time it runs from the script: almost no tokens instead of 900.");
});

test("J11 resultWords: a replay run: done with the saved script in N tokens", () => {
  const w = resultWords({ summary: "WhatsApp: all saved steps done.", status: "done", mode: "replay", tokens: 0, savedAs: null });
  assert.equal(w.line, "Done with the saved script in 0 tokens.");
  assert.equal(w.next, null);
});

test("J11 resultWords: a run that did not finish, or old facts: its own summary", () => {
  assert.deepEqual(resultWords({ summary: "Stopped by you.", status: "stopped", mode: "training", did: WA_DID, tokens: 10 }), { line: "Stopped by you.", next: null });
  assert.deepEqual(resultWords({ summary: "4 steps saved.", status: "done", tokens: 10 }), { line: "4 steps saved.", next: null });
});

const resultCard = (facts: Record<string, unknown>, save = true) => html("result", {
  runId: ID, summary: "4 steps saved.",
  ...(save ? { save: { draftSkillId: ID, name: "Message chinnu", agentId: ID } } : {}),
  facts: {
    runLabel: "run 1", title: "Message chinnu", who: "cyan", agent: null, status: "done", durationSec: 40, refValue: null,
    stepsByMethod: { ai: 3 }, tokens: 41200, evidence: [], mode: "training", site: "web.whatsapp.com", did: WA_DID,
    replayTokens: 200, savedAs: null, ...facts,
  },
});

test("J11 result card: one sentence + name field + [Save] as the ONE primary", () => {
  const h = resultCard({});
  assert.match(h, /<p class="tpl-wrap">Done: opened WhatsApp, searched chinnu, typed in the message box, you sent it\.<\/p>/);
  assert.match(h, /<input[^>]*value="Message chinnu"/);
  assert.equal(primaries(h), 1);
  assert.match(h, /about 200 tokens instead of 41,200/);
  assert.doesNotMatch(h, /run again/);
});

test("J11 result card: after Save: no field, no primary, Saved as <name>", () => {
  const h = resultCard({ savedAs: "Message chinnu" });
  assert.doesNotMatch(h, /<input/);
  assert.equal(primaries(h), 0);
  assert.match(h, /Saved as Message chinnu\. Next time it runs from the script: about 200 tokens instead of 41,200\./);
});
