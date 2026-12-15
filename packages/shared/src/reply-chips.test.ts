/** Panel feature 1: reply chips. Protocol validation, limits, the stop-list filter and the show / hide rule. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { answerChips } from "./calm.ts";
import {
  REPLY_CHIP_LEN, REPLY_CHIP_MAX, chipsAllowedAt, chipsToShow, cleanChips, namesStopAct, zReplyChip, zReplyChips,
} from "./reply-chips.ts";

test("protocol: 1-3 chips, each 1-24 chars, one line, all different", () => {
  assert.equal(REPLY_CHIP_MAX, 3);
  assert.equal(REPLY_CHIP_LEN, 24);
  assert.ok(zReplyChips.safeParse(["WhatsApp"]).success);
  assert.ok(zReplyChips.safeParse(["WhatsApp", "Telegram", "Not now"]).success);
  assert.ok(!zReplyChips.safeParse([]).success, "none is not a chip list (leave the field out)");
  assert.ok(!zReplyChips.safeParse(["a", "b", "c", "d"]).success, "4 chips");
  assert.ok(!zReplyChips.safeParse(["Yes", "yes"]).success, "the same chip twice");
  assert.ok(zReplyChip.safeParse("x".repeat(24)).success);
  assert.ok(!zReplyChip.safeParse("x".repeat(25)).success, "25 chars");
  assert.ok(!zReplyChip.safeParse("   ").success, "empty");
  assert.ok(!zReplyChip.safeParse("two\nlines").success);
  assert.ok(!zReplyChip.safeParse("/yes").success, "a chip is never a / command");
  assert.ok(!zReplyChip.safeParse("Use 123456").success, "no code or number");
  assert.ok(!zReplyChips.safeParse("Yes").success, "a list, not a string");
});

test("a chip never names a payment, a signing or a final submit", () => {
  for (const s of ["Pay now", "Make payment", "Sign with DSC", "Verify with EVC", "E-verify", "Submit it", "Final submit",
    "File the return", "File it", "Type the OTP", "Solve captcha", "Sign it", "Use UPI", "Checkout"]) {
    assert.ok(namesStopAct(s), s);
    assert.ok(!zReplyChip.safeParse(s).success, s);
  }
  for (const s of ["WhatsApp", "Telegram", "Yes", "No", "Not now", "Chinnu Work", "Show details", "Which file?", "Sign in"]) {
    assert.ok(zReplyChip.safeParse(s).success, s);
  }
});

test("cleanChips: folds spaces, drops long / unsafe / repeated chips, keeps at most 3, never cuts one", () => {
  assert.deepEqual(cleanChips(["  Whats   App ", "Telegram", "telegram", "Pay now", "x".repeat(30), "Signal", "Email"]), ["Whats App", "Telegram", "Signal"]);
  assert.deepEqual(cleanChips("Yes"), []);
  assert.deepEqual(cleanChips([1, null, "Ok"]), ["Ok"]);
});

test("no chips while a stop-list or secret step waits", () => {
  for (const gateKind of ["PAYMENT", "DSC", "EVC", "SUBMIT", "OTP", "CAPTCHA", "LOGIN", "AADHAAR"]) assert.equal(chipsAllowedAt({ gateKind }), false, gateKind);
  for (const wait of ["approve", "review", "login", "code"]) assert.equal(chipsAllowedAt({ wait }), false, wait);
  assert.equal(chipsAllowedAt({ wait: "answer" }), true);
  assert.equal(chipsAllowedAt({ wait: "stuck", gateKind: null }), true);
  assert.equal(chipsAllowedAt({}), true);
});

test("chipsToShow: the newest plain message only; gone after a tap or while typing", () => {
  const base = { markdown: "Which app should I use?", chips: ["WhatsApp", "Telegram"], latest: true, plain: true };
  assert.deepEqual(chipsToShow(base), ["WhatsApp", "Telegram"]);
  assert.deepEqual(chipsToShow({ ...base, latest: false }), [], "an older message");
  assert.deepEqual(chipsToShow({ ...base, tapped: true }), [], "the user tapped one");
  assert.deepEqual(chipsToShow({ ...base, typing: true }), [], "the user types");
  assert.deepEqual(chipsToShow({ ...base, plain: false }), [], "a card with its own buttons");
  assert.deepEqual(chipsToShow({ ...base, markdown: "Should I submit the GST return now?" }), [], "a question about a final submit");
  assert.deepEqual(chipsToShow({ ...base, markdown: "Ready to pay ₹500?" , chips: ["Yes", "No"] }), [], "a question about a payment");
});

test("chipsToShow: the agent's own chips first; else the question's own options, all or none", () => {
  const guess = answerChips;
  assert.deepEqual(chipsToShow({ markdown: "Which app: WhatsApp or Telegram?", latest: true, plain: true, guess }), ["WhatsApp", "Telegram"]);
  assert.deepEqual(chipsToShow({ markdown: "Which app: WhatsApp or Telegram?", chips: ["Signal"], latest: true, plain: true, guess }), ["Signal"]);
  // 4 options: answerChips gives 4, more than 3 chips: none (never 3 of the 4).
  assert.deepEqual(chipsToShow({ markdown: "Which one: A, B, C or D?", latest: true, plain: true, guess }), []);
  assert.deepEqual(chipsToShow({ markdown: "Should I play it now?", latest: true, plain: true, guess }), ["Yes", "No"]);
});
