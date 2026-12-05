import assert from "node:assert/strict";
import { test } from "node:test";
import { bindHash, type TrainingLoopState } from "@orchesh/db";
import { addHint, cleanHint, guideWithHints, HINT_CHARS, hintHasSecret, hintHasValue, hintMayNote, hintMayResume, isUserGate, MAX_HINTS, pageHasSecret, ruleAskDue, takeHint } from "./hints";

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

// R1 (M1b review, 6 Dec 2026): the check runs on hashes (bindHash, like turnTraining) and must not miss a value
// because of punctuation, quotes or length.
test("hintHasValue R1: punctuation and quotes around a value do not hide it (real bindHash)", () => {
  const salt = "s4lt";
  const held = new Set(["Ravi Kumar", "chinnu", "Flat 4, MG Road"].map((v) => bindHash(salt, v)));
  const isValue = (w: string) => held.has(bindHash(salt, w));
  assert.equal(hintHasValue("type Ravi Kumar, then press next", isValue), true);
  assert.equal(hintHasValue(`the name is "Ravi Kumar"`, isValue), true);
  assert.equal(hintHasValue("the name is (ravi kumar).", isValue), true);
  assert.equal(hintHasValue("click 'chinnu'!", isValue), true);
  // A value with inner punctuation is found as typed, also with quotes around it.
  assert.equal(hintHasValue(`address is "Flat 4, MG Road".`, isValue), true);
  assert.equal(hintHasValue("click the search icon, then next", isValue), false);
  // L1 still holds: the same value in the order text does not block.
  assert.equal(hintHasValue(`click "chinnu".`, isValue, "message chinnu saying hi"), false);
});

test("hintHasValue R1: a value longer than 8 words (an address) is found", () => {
  const salt = "s4lt";
  const addr = "Flat 12 Second Floor Sri Sai Residency Near Old Bus Stand Kukatpally Hyderabad";
  const held = new Set([bindHash(salt, addr)]);
  const isValue = (w: string) => held.has(bindHash(salt, w));
  assert.equal(hintHasValue(`type ${addr} in the address box`, isValue), true);
  assert.equal(hintHasValue(`type ${addr.toUpperCase()}.`, isValue), true);
  assert.equal(hintHasValue("type the address in the address box", isValue), false);
});

test("hintHasSecret R1: a password, PIN or OTP typed as a hint is refused", () => {
  for (const h of [
    "password is Tiger@123", "the password: hunter", "pwd=Tiger@123", "password:hunter2", "use pin 4321",
    "otp is 482913", "PIN is 1234 then next", "my mpin is 9876", "login with Tiger@123", "type ab#12cd in the box",
    "the passcode is sunflower",
  ]) assert.equal(hintHasSecret(h), true, h);
  for (const h of [
    "click the pin icon", "enter the password then click login", "the password is wrong, click forgot password",
    "otp is sent to the phone, wait", "click on chinnu just below the search box", "open services.gst.gov.in first",
    "step 2: click next", "the pin code box is below", "click the password field",
  ]) assert.equal(hintHasSecret(h), false, h);
});

test("pageHasSecret R1: a page with a password or secret field takes no hint; unknown page: no block", () => {
  assert.equal(pageHasSecret({ els: [{ secret: true }, {}] }), true);
  assert.equal(pageHasSecret({ els: [{}, { secret: false }] }), false);
  assert.equal(pageHasSecret(undefined), false);
});

// R7 part (M1b review, 6 Dec 2026): a hint must not drop a step the user recorded that waits for its after-snapshot.
test("takeHint R7: the hint resumes the stuck step and keeps a pending manual step", () => {
  const base = (): TrainingLoopState => ({
    steps: [], domains: [], phase: "stuck", tries: 3, acts: 5, nextNo: 2, recent: [{ key: "k" }], idle: { n: 2, sig: "p", saved: 1 },
    stuck: { intent: "open the chat", stepId: "s02", tries: 3 },
  });
  const tr = base();
  assert.equal(takeHint(tr, "click the search icon"), true);
  assert.equal(tr.phase, "explore");
  assert.deepEqual(tr.hints, ["click the search icon"]);
  assert.equal(tr.tries, 0);
  assert.equal(tr.stuck, undefined);
  assert.deepEqual(tr.recent, []);
  assert.equal(tr.idle, undefined);
  assert.match(tr.lastError!, /^"open the chat": /);

  const manual = { op: "CLICK" as const, role: "button", label: ["Chats"], pageSig: "p" };
  const pending = { ...base(), manual };
  assert.equal(takeHint(pending, "then click send"), true);
  assert.deepEqual(pending.manual, manual, "the recorded step is still saved when its snapshot arrives");
  assert.equal(pending.stuck?.intent, "open the chat", "manualChecked still has the stuck intent");

  const notStuck = { ...base(), phase: "explore" as const };
  assert.equal(takeHint(notStuck, "x"), false);
  assert.equal(notStuck.hints, undefined);
});

// M3 C1: a chat message while a training run works (not only on a stuck step) is a turn of it: kept as a hint for the
// next explorer call. Never on an R4 gate, a field review, a finishing run or a replay run.
test("C1 hintMayNote: a working training run notes the user's turn; gates, review, finishing and replay do not", () => {
  for (const phase of ["explore", "rule", "away", "ask"] as const) assert.equal(hintMayNote({ mode: "training", phase, openGate: null }), true, phase);
  assert.equal(hintMayNote({ mode: "training", phase: "explore", openGate: "OTP" }), false);
  for (const phase of ["gate", "review", "finishing", "done", "stuck", undefined] as const) assert.equal(hintMayNote({ mode: "training", phase, openGate: null }), false, String(phase));
  assert.equal(hintMayNote({ mode: "replay", phase: "explore", openGate: null }), false);
});

// M8 F5: "Keep this as a rule?" is asked only after the hint led to a step that worked, not when the hint is taken.
test("F5 takeHint keeps the hint as a rule question for later; ruleAskDue gives it once", () => {
  const tr: TrainingLoopState = {
    steps: [], domains: [], phase: "stuck", tries: 3, acts: 5, nextNo: 2, stuck: { intent: "open the chat", stepId: "s02", tries: 3 },
  };
  assert.equal(takeHint(tr, "click the chat row under the search box"), true);
  assert.equal(tr.ruleAsk, "click the chat row under the search box");
  assert.equal(ruleAskDue(tr), "click the chat row under the search box");
  assert.equal(tr.ruleAsk, undefined, "asked once");
  assert.equal(ruleAskDue(tr), undefined);
  // A second hint before any step worked: the newest hint is the one asked about.
  tr.phase = "stuck";
  takeHint(tr, "first");
  tr.phase = "stuck";
  takeHint(tr, "second");
  assert.equal(tr.ruleAsk, "second");
});
