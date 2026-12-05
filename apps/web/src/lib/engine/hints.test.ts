import assert from "node:assert/strict";
import { test } from "node:test";
import { addHint, cleanHint, guideWithHints, HINT_CHARS, hintHasValue, hintMayResume, isUserGate, MAX_HINTS } from "./hints";

test("cleanHint: one line, trimmed, control characters out", () => {
  assert.equal(cleanHint("  you didnt click\n\ton  chinnu chat \u0007 "), "you didnt click on chinnu chat");
});

test("cleanHint: empty words give null", () => {
  assert.equal(cleanHint(" \n\t "), null);
});

test("cleanHint: capped at HINT_CHARS", () => {
  const h = cleanHint("a".repeat(500))!;
  assert.equal(h.length, HINT_CHARS);
});

test("addHint: newest last, at most MAX_HINTS, a repeat moves to the end", () => {
  let hints: string[] | undefined;
  for (let i = 1; i <= MAX_HINTS + 2; i++) hints = addHint(hints, `hint ${i}`);
  assert.equal(hints!.length, MAX_HINTS);
  assert.equal(hints![0], "hint 3");
  assert.equal(hints!.at(-1), `hint ${MAX_HINTS + 2}`);
  assert.deepEqual(addHint(["a", "b", "c"], "a"), ["b", "c", "a"]);
});

test("guideWithHints: no hints keeps the guide; hints go first", () => {
  assert.equal(guideWithHints("the guide", undefined), "the guide");
  assert.equal(guideWithHints(undefined, []), undefined);
  assert.equal(guideWithHints(undefined, ["click chat"]), "Hints from the user (newest last):\n- click chat");
  assert.equal(guideWithHints("the guide", ["x"]), "Hints from the user (newest last):\n- x\n\nthe guide");
});

test("isUserGate: every R4 gate kind is the user's; hand-over kinds and none are not", () => {
  for (const k of ["LOGIN", "CAPTCHA", "OTP", "AADHAAR", "GSK", "DSC", "EVC", "PAYMENT", "SUBMIT"]) assert.equal(isUserGate(k), true, k);
  for (const k of ["BLOCKED", "MISSING_DATA", "PORTAL_DOWN", "OTHER", "", null, undefined]) assert.equal(isUserGate(k), false, String(k));
});

test("hintMayResume: only a training run on a stuck step with no R4 gate open", () => {
  assert.equal(hintMayResume({ mode: "training", phase: "stuck", openGate: null }), true);
  assert.equal(hintMayResume({ mode: "training", phase: "stuck", openGate: "BLOCKED" }), true);
  assert.equal(hintMayResume({ mode: "training", phase: "stuck", openGate: "OTP" }), false);
  assert.equal(hintMayResume({ mode: "training", phase: "gate", openGate: "LOGIN" }), false);
  assert.equal(hintMayResume({ mode: "training", phase: "gate", openGate: null }), false);
  for (const phase of ["ask", "rule", "away", "review", "explore", undefined]) {
    assert.equal(hintMayResume({ mode: "training", phase, openGate: null }), false, String(phase));
  }
  assert.equal(hintMayResume({ mode: "replay", phase: "stuck", openGate: null }), false);
  assert.equal(hintMayResume({ mode: "prepare", phase: undefined, openGate: null }), false);
});

test("hintHasValue: any word run that is a value blocks the hint", () => {
  const values = new Set(["ravi kumar", "chinnu"]);
  const isValue = (w: string) => values.has(w.toLowerCase());
  assert.equal(hintHasValue("type Ravi Kumar in the box", isValue), true);
  assert.equal(hintHasValue("you didnt click on chinnu chat", isValue), true);
  assert.equal(hintHasValue("click the search icon first", isValue), false);
  assert.equal(hintHasValue("", isValue), false);
});

test("hintHasValue: a value word run that is also in the order text does not block the hint (L1)", () => {
  const values = new Set(["ravi kumar", "chinnu", "hi"]);
  const isValue = (w: string) => values.has(w.toLowerCase());
  const order = "message chinnu saying hi on whatsapp";
  // The live case (6 Dec 02:02): "chinnu" is the search value, but the AI already sees it in the order.
  assert.equal(hintHasValue("click on chinnu just below the search box", isValue, order), false);
  // Case and spaces are normalised like bindHash; punctuation at a word edge does not count.
  assert.equal(hintHasValue("click on Chinnu just below", isValue, "Message  CHINNU, saying hi on WhatsApp"), false);
  assert.equal(hintHasValue("click on chinnu.", (w) => w === "chinnu.", order), false);
  // A value NOT in the order still blocks the hint.
  assert.equal(hintHasValue("click on chinnu then type Ravi Kumar", isValue, order), true);
  // Whole words only: a value inside a longer order word is not in the order.
  assert.equal(hintHasValue("type hi there", (w) => w === "hi", "message chinnu saying hiya"), true);
  // Order runs must be contiguous words: "chinnu hi" is not a run of the order.
  assert.equal(hintHasValue("type chinnu hi", (w) => w === "chinnu hi", order), true);
  // No order (or an empty one): the old rule.
  assert.equal(hintHasValue("click on chinnu", isValue), true);
  assert.equal(hintHasValue("click on chinnu", isValue, ""), true);
  assert.equal(hintHasValue("click on chinnu", isValue, null), true);
});
