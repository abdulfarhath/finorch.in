/**
 * M5 D4: a NEW order with no routed saved subagent is matched by intent (goal + site) against the user's saved
 * subagents before learning starts; a good match offers "I know this one: <name>. [run it] [learn again]".
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { intentScore, knownMatch, KNOWN_MIN, type IntentCandidate } from "./intent-match";

const wa: IntentCandidate = {
  subagentId: "s-wa", name: "WhatsApp message", goal: "message ravi saying hello on whatsapp",
  examples: [], keywords: [], sites: ["web.whatsapp.com"],
};
const yt: IntentCandidate = {
  subagentId: "s-yt", name: "YouTube song", goal: "play husn song on youtube", examples: [], keywords: [], sites: ["www.youtube.com"],
};
const gst: IntentCandidate = {
  subagentId: "s-gst", name: "GST return status", goal: "check gst return status", examples: ["track gstr 3b filing"], keywords: [],
  sites: ["services.gst.gov.in"],
};

test("the same kind of order on the same site matches", () => {
  assert.equal(knownMatch("message chinnu saying hi on whatsapp", [yt, wa, gst])?.subagentId, "s-wa");
  assert.equal(knownMatch("message ravi saying good morning on whatsapp", [yt, wa])?.subagentId, "s-wa");
  assert.equal(knownMatch("play kesariya song on youtube", [yt, wa])?.subagentId, "s-yt");
});

test("the very same words match without a site word", () => {
  assert.equal(knownMatch("check gst return status", [gst])?.subagentId, "s-gst");
});

test("a different task on the same site does not match", () => {
  assert.equal(knownMatch("search chinnu on whatsapp", [wa]), null);
  assert.equal(knownMatch("open whatsapp", [wa]), null);
});

test("the same task on another site does not match", () => {
  assert.equal(knownMatch("message chinnu saying hi on telegram", [wa]), null);
  assert.equal(knownMatch("message chinnu saying hi on https://web.telegram.org", [wa]), null);
});

test("an unrelated order matches nothing; no candidates = null", () => {
  assert.equal(knownMatch("file my income tax return", [wa, yt]), null);
  assert.equal(knownMatch("message chinnu", []), null);
  assert.equal(knownMatch("", [wa]), null);
});

test("score: site bonus only when the order names the candidate's site; threshold is tested", () => {
  const withSite = intentScore("message chinnu saying hi on whatsapp", wa);
  const noSite = intentScore("message chinnu saying hi", wa);
  assert.ok(withSite > noSite, `${withSite} > ${noSite}`);
  assert.ok(withSite >= KNOWN_MIN);
  assert.ok(intentScore("search chinnu on whatsapp", wa) < KNOWN_MIN);
  assert.equal(intentScore("message chinnu on telegram.org", wa), 0);
});

test("two close candidates: the best one wins, a tie is not a match", () => {
  const wa2 = { ...wa, subagentId: "s-wa2", name: "WhatsApp hello" };
  assert.equal(knownMatch("message chinnu saying hi on whatsapp", [wa, wa2]), null);
  const other = { ...wa, subagentId: "s-wa3", name: "Family photo", goal: "message the family group a photo on whatsapp" };
  assert.equal(knownMatch("message chinnu saying hi on whatsapp", [other, wa])?.subagentId, "s-wa");
});

// D-rev20: an order that names ANOTHER site (with or without a dot) never matches a skill of a different site.
test("D-rev20: 'message chinnu on instagram' never matches the WhatsApp skill (site word without a dot)", () => {
  assert.equal(intentScore("message chinnu saying hi on instagram", wa), 0);
  assert.equal(knownMatch("message chinnu saying hi on instagram", [wa, yt]), null);
  assert.equal(knownMatch("message chinnu saying hi on instagram.com", [wa]), null);
  assert.equal(knownMatch("play kesariya song on youtube", [wa]), null);
});

test("D-rev20: the skill's own site word still matches; a site word of another candidate counts too", () => {
  assert.equal(knownMatch("message chinnu saying hi on whatsapp", [wa])?.subagentId, "s-wa");
  const mail: IntentCandidate = { subagentId: "s-mail", name: "Mail", goal: "send a mail to ravi", examples: [], keywords: [], sites: ["mail.google.com"] };
  assert.equal(knownMatch("send a mail to chinnu on gmail", [mail])?.subagentId, "s-mail", "gmail is google's mail site");
  const tally: IntentCandidate = { subagentId: "s-t", name: "Tally day book", goal: "export the day book", examples: [], keywords: [], sites: ["tallysite.example"] };
  assert.equal(knownMatch("export the day book on tallysite", [tally])?.subagentId, "s-t");
  assert.equal(knownMatch("message ravi saying hello on tallysite", [wa, tally]), null, "a site word of another candidate is a site too");
});

// CORE2-5 phase 2 (RN-1, runs:known-skill-routed-first): the owner gives the same task in other words.
test("phase 2: the same task in other words matches (send = message, hi = hello; 'saying' is a joining word)", () => {
  const saved: IntentCandidate = {
    subagentId: "s-msg", name: "message a contact", goal: "message chinnu saying hi on whatsapp",
    examples: ["message chinnu saying hi on whatsapp"], keywords: ["bench", "task", "saved"], sites: ["whatsapp.test"],
  };
  assert.equal(knownMatch("send hello to husn on whatsapp", [saved])?.subagentId, "s-msg");
  assert.equal(knownMatch("text hey to ravi on whatsapp", [saved])?.subagentId, "s-msg");
  assert.equal(knownMatch("search husn on whatsapp", [saved]), null, "another task on the same site still does not match");
  assert.equal(knownMatch("send hello to husn on instagram", [saved]), null, "another site still does not match");
});
