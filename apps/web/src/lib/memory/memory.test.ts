/**
 * M5 memory (D2, D3, D5, D6, C2; DECISIONS_LOG D-mem1). Pure parts: the "remember / always / never" command,
 * the per-scope caps, the safety refusal (PII, a secret, a session value), the explorer rules block, the rolling
 * summary and the outcome line. Pattern from VCFO ask memory (code decides, no AI call) and FirmOS (refuse, never store).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MEMORY_CAPS, overCap } from "@orchesh/db";
import {
  OUTCOME_MAX, REFUSED_WORDS, RULES_HEADING, SUMMARY_MAX, chatContext, guideWithRules, memoryRefused, outcomeLine, recentUserLines,
  rememberedWords, rollSummary, ruleAskWords, rulesBlock, siteKey, teachingFrom,
} from "./memory";

const ctx = { site: null as string | null, subagentId: null as string | null, namedHost: null as string | null };

test("D3: 'remember that …' / 'always …' / 'never …' is a rule; the lead-in is dropped, always / never stay", () => {
  assert.deepEqual(teachingFrom("Remember that the search box is at the top left", ctx), { text: "The search box is at the top left", scope: "me", scopeKey: null });
  assert.deepEqual(teachingFrom("remember to close the cookie banner first", ctx), { text: "Close the cookie banner first", scope: "me", scopeKey: null });
  assert.deepEqual(teachingFrom("ALWAYS press Escape to close pop-ups", ctx), { text: "Always press Escape to close pop-ups", scope: "me", scopeKey: null });
  assert.deepEqual(teachingFrom("never click the Archive button", ctx), { text: "Never click the Archive button", scope: "me", scopeKey: null });
});

test("D3: talk is not a rule: questions, 'never mind', 'always wondered', too short, other words first", () => {
  for (const t of ["remember what I said?", "never mind", "Never mind, stop it", "always wondered how this works", "always ok", "search chinnu now", "can you remember this", ""]) {
    assert.equal(teachingFrom(t, ctx), null, t);
  }
});

test("D3: scope = the chat's site unless the words name another scope (everywhere / a host / this subagent)", () => {
  const onSite = { ...ctx, site: "web.whatsapp.com" };
  assert.deepEqual(teachingFrom("always open the chat list first", onSite), { text: "Always open the chat list first", scope: "site", scopeKey: "web.whatsapp.com" });
  assert.deepEqual(teachingFrom("always close pop-ups on every site", onSite), { text: "Always close pop-ups", scope: "me", scopeKey: null });
  assert.deepEqual(teachingFrom("remember for me: dark pages are fine", onSite), { text: "Dark pages are fine", scope: "me", scopeKey: null });
  assert.deepEqual(teachingFrom("never autoplay on youtube.com", { ...onSite, namedHost: "youtube.com" }), { text: "Never autoplay on youtube.com", scope: "site", scopeKey: "youtube.com" });
  assert.deepEqual(teachingFrom("always pick the first result for this subagent", { ...onSite, subagentId: "s1" }), { text: "Always pick the first result", scope: "subagent", scopeKey: "s1" });
  // "for this subagent" with no subagent in the chat: the site, as if the words were not there.
  assert.equal(teachingFrom("always pick the first result for this subagent", onSite)?.scope, "site");
});

test("D3: a rule is at most 300 characters", () => {
  const r = teachingFrom(`always ${"click next ".repeat(60)}`, ctx);
  assert.ok(r && r.text.length <= 300);
});

test("D3 caps: me 15, site 20, subagent 20; the oldest go", () => {
  assert.deepEqual(MEMORY_CAPS, { me: 15, site: 20, subagent: 20 });
  const newestFirst = Array.from({ length: 17 }, (_, i) => ({ id: `m${17 - i}` }));
  assert.deepEqual(overCap(newestFirst, MEMORY_CAPS.me), ["m2", "m1"]);
  assert.deepEqual(overCap(newestFirst.slice(0, 15), MEMORY_CAPS.me), []);
});

test("D6: a phone number, a PAN, an Aadhaar, an email or 'my password is x' is refused, never saved", () => {
  for (const t of [
    "always use 9876543210 for the phone", "remember my PAN is ABCDE1234F", "always type 2345 6789 0123", "remember mail ravi@example.com",
    "remember my password is hunter", "always login with pwd: Tiger@123", "remember the otp is 482913",
  ]) {
    assert.ok(memoryRefused(t), t);
  }
  assert.equal(memoryRefused("Always press Escape to close pop-ups"), false);
  assert.equal(memoryRefused("Never click the password reset link"), false);
  assert.equal(REFUSED_WORDS, "Not kept: it looked like personal data or a secret.");
});

test("D6: a rule that holds a stored session value is refused (hashes only, like a hint)", () => {
  const isValue = (w: string) => w.toLowerCase() === "chinnu";
  assert.ok(memoryRefused("always message Chinnu first", isValue));
  assert.equal(memoryRefused("always message the first contact", isValue), false);
});

test("D3: the reply card words", () => {
  assert.equal(rememberedWords("Always press Escape"), "I'll remember: Always press Escape");
});

test("D3: the explorer rules block: heading, one line per rule, capped, empty when there is none", () => {
  assert.equal(rulesBlock([]), "");
  const b = rulesBlock([{ text: "Always press Escape" }, { text: "Never click Archive" }]);
  assert.equal(b, `${RULES_HEADING}\n- Always press Escape\n- Never click Archive`);
  assert.ok(rulesBlock(Array.from({ length: 55 }, () => ({ text: "x".repeat(300) }))).length <= 1500);
  // Rules go first in the guide, so the guide's 4000-char cut never drops them.
  assert.equal(guideWithRules("Hints from the user", [{ text: "Always press Escape" }]), `${RULES_HEADING}\n- Always press Escape\n\nHints from the user`);
  assert.equal(guideWithRules(undefined, []), undefined);
  assert.equal(guideWithRules("g", []), "g");
});

test("D5: the outcome line names steps and the end, at most 200 chars, never a session value", () => {
  const isValue = (w: string) => w.toLowerCase() === "chinnu" || w === "hi there";
  const line = outcomeLine({ intents: ["open WhatsApp", "search Chinnu", "type hi there", "type session.message"], status: "ready_to_submit", isValue });
  assert.equal(line, "open WhatsApp, type session.message — waiting for you to press submit");
  assert.ok(!/chinnu|hi there/i.test(line));
  assert.equal(outcomeLine({ intents: [], status: "failed" }), "no step done — stopped with an error");
  assert.equal(outcomeLine({ intents: ["open site"], status: "waiting_human", waitingFor: "log in" }), "open site — waiting for you to log in");
  assert.equal(outcomeLine({ intents: ["call 9876543210"], status: "done" }), "no step done — done", "PII in an intent is dropped too");
  const long = outcomeLine({ intents: Array.from({ length: 40 }, (_, i) => `step number ${i + 1}`), status: "done" });
  assert.ok(long.length <= OUTCOME_MAX, String(long.length));
  assert.ok(long.startsWith("(+"), long);
  assert.ok(long.endsWith("step number 40 — done"), long);
});

test("D2: the rolling summary adds the newest line and drops the oldest lines to fit 1200 chars", () => {
  assert.equal(rollSummary(null, "a — done"), "a — done");
  assert.equal(rollSummary("a — done", "b — done"), "a — done\nb — done");
  let s: string | null = null;
  for (let i = 0; i < 30; i++) s = rollSummary(s, `${String(i).padStart(2, "0")} ${"x".repeat(150)}`);
  assert.ok(s!.length <= SUMMARY_MAX);
  assert.ok(s!.endsWith(`29 ${"x".repeat(150)}`));
  assert.ok(!s!.includes(`\n00 `) && !s!.startsWith("00 "), "oldest dropped");
  assert.equal(rollSummary("old", ""), "old");
});

test("C2: the last up to 5 user messages, each <= 200 chars, PII / secret / value ones and placeholders skipped", () => {
  const isValue = (w: string) => w.toLowerCase() === "ravi";
  const newestFirst = [
    "now search chinnu", "(Message not kept: it looked like personal data or a secret.)", "call 9876543210", "my password is hunter",
    "message ravi", "open youtube", "play a song", "x".repeat(300), "older one", "oldest",
  ];
  assert.deepEqual(recentUserLines(newestFirst, isValue), ["older one", "x".repeat(200), "play a song", "open youtube", "now search chinnu"]);
});

test("C2: the follow-up context has the earlier goal, the summary and the user's recent messages, and no value", () => {
  const isValue = (w: string) => w.toLowerCase() === "ravi";
  const c = chatContext({ prevGoal: "send hi to chinnu on whatsapp", summary: "open WhatsApp — done", newestFirst: ["message ravi", "send hi to chinnu on whatsapp"], isValue });
  assert.ok(c);
  assert.match(c, /earlier task here was: "send hi to chinnu on whatsapp"/);
  assert.match(c, /What happened so far in this chat:\nopen WhatsApp — done/);
  assert.match(c, /The user's recent messages \(oldest first\):\n- send hi to chinnu on whatsapp/);
  assert.ok(!/ravi/i.test(c));
  assert.equal(chatContext({ prevGoal: "(not kept)", summary: null, newestFirst: [] }), undefined);
});

test("D3: the site key is the host name (the dev simulator's origin too)", () => {
  assert.equal(siteKey("web.whatsapp.com"), "web.whatsapp.com");
  assert.equal(siteKey("http://localhost:3100"), "localhost");
  assert.equal(siteKey(null), null);
});

// M8 F5: the rule question comes after the hint worked, and says so.
test("F5 ruleAskWords: asked after a step worked, names the host", () => {
  assert.equal(ruleAskWords("web.whatsapp.com"), "That worked. Keep your hint as a rule for web.whatsapp.com?");
});

// D-free: a taught rule that asks before a final send is left out of the explorer's rules while free mode is ON.
test("D-free asksBeforeSend: the ask-before-send rules, and only those", async () => {
  const { asksBeforeSend } = await import("./memory");
  assert.equal(asksBeforeSend("Before any final send, show me the message and ask me to confirm."), true);
  assert.equal(asksBeforeSend("always ask before you submit the form"), true);
  assert.equal(asksBeforeSend("Never pay without my approval"), false, "Pay stays the owner's: a rule about paying is kept");
  for (const kept of ["Always ask me before you click Pay", "Ask before any payment or submit", "Confirm with me before submitting the OTP", "check with me before filing the GST return", "ask before Purchase/Subscribe/Renew", "ask before submitting the order", "Always ask me before placing an order and submitting it", "Always ask before you press Subscribe or Renew", "ask me before you click Purchase", "ask me before you submit anything on reg.gov.in"]) assert.equal(asksBeforeSend(kept), false, `kept: ${kept}`);
  assert.equal(asksBeforeSend("ask before sending messages"), true, "a plain send rule is dropped in free mode");
  assert.equal(asksBeforeSend("always use the saved address"), false);
  assert.equal(asksBeforeSend("on whatsapp the search box is at the top"), false);
});
