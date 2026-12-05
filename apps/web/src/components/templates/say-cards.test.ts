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

test("I7: your-turn: one sentence, buttons inline, no title bar, private step says nothing is seen", () => {
  const h = html("your_turn", { runId: ID, stepNo: 1, kind: "LOGIN", instructions: ["x"], facts: {
    runLabel: "run 1", title: "t", who: "cyan", openedAt: "2026-12-06T10:00:00.000Z", deadlineAt: null, site: "web.whatsapp.com" } });
  assert.match(h, /<p class="tpl-wrap">Sign in to WhatsApp in the tab, then press the button\. I don’t see what you type\.<\/p>/);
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
