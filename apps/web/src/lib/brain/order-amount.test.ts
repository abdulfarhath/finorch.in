// D-pop7a (live run 7, amazon-shoes): "running shoes under 3000" reached the brain as "under [number]", so FINORCH asked
// for the top price the order already gave. A short amount / limit / year in the USER'S ORDER now reaches the brain;
// page text, digit runs with no amount words, OTPs and real PII shapes stay masked.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scanPii } from "@orchesh/ai-proxy";
import { blind, brainVars, HIDDEN_SECRET, maskDigitRuns, stateText, type BrainFacts } from "./context";

const AMAZON = "on amazon.in search 'running shoes under 3000', compare the top 3 results and tell me the best one with reasons. Do not add anything to the cart.";

test("D-pop7a: the order's price limit reaches the brain (message, goal and chat turn)", () => {
  const f: BrainFacts = { turns: [{ role: "user", text: AMAZON }], goal: AMAZON, site: null, run: null, rules: [] };
  const v = brainVars(f, AMAZON);
  for (const slot of [v.message!, v.state!, v.chat!]) {
    assert.match(slot, /under 3000/, slot);
    assert.doesNotMatch(slot, /\[number\]/);
  }
  assert.match(stateText(f), /under 3000/);
});

test("D-pop7a: marked amounts, ranges and years in an order are kept", () => {
  const kept: [string, string][] = [
    ["shoes under 3000", "3000"], ["budget of 15000 for a laptop bag", "15000"], ["price below ₹2500", "2500"],
    ["₹4999 or less", "4999"], ["rs. 1200 max", "1200"], ["around 2500 rupees", "2500"], ["4500/- only", "4500"],
    ["between 2000 and 3000", "2000 and 3000"], ["from 1500 to 2500", "1500 to 2500"], ["under 2000-3000", "2000-3000"],
    ["GST return for 2024", "2024"], ["the top 1000 words", "1000"], ["less than $1500", "1500"],
  ];
  for (const [order, want] of kept) assert.ok(blind(order, undefined, 240, true).includes(want), `${order} -> ${blind(order, undefined, 240, true)}`);
});

test("D-pop7a: bare runs, secrets, ids, card groups and page text stay masked", () => {
  const masked = [
    "msg 4821 to chinnu", "my otp is 482913", "the pin under 4821", "code 1234 under the box", "call 5555 about 3000",
    "card 4111 1111 1111 1111 under 3000", "order 12345678 under", "account under 123456", "under 12345678",
  ];
  for (const order of masked) {
    const b = blind(order, undefined, 240, true);
    assert.ok(b === HIDDEN_SECRET || !/\d{4,}/.test(b), `${order} -> ${b}`);
  }
  // Not the order (page text, assistant lines): every run of 4+ stays masked, as today.
  assert.equal(blind("shoes under 3000"), "shoes under [number]");
  assert.equal(maskDigitRuns("price under 3000"), "price under [number]");
  // Real PII shapes are cut before (maskPii) in order mode too.
  for (const order of ["send to 9876543210 under 3000", "pan ABCPE1234F under 3000", "pay under 3000 to 123456789012"]) {
    const b = blind(order, undefined, 240, true);
    assert.deepEqual(scanPii([b]), [], b);
    assert.doesNotMatch(b, /9876543210|ABCPE1234F|123456789012/);
  }
});

test("D-pop7a: the chat history keeps the user's amount; the assistant's lines stay masked", () => {
  const f: BrainFacts = { turns: [{ role: "user", text: "shoes under 3000" }, { role: "assistant", text: "Top result costs 2999 rupees" }], goal: null, site: null, run: null, rules: [] };
  const chat = brainVars(f, "").chat!;
  assert.match(chat, /user: shoes under 3000/);
  assert.match(chat, /you: Top result costs \[number\] rupees/);
});
