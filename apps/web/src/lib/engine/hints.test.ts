import assert from "node:assert/strict";
import { test } from "node:test";
import { bindHash, type TrainingLoopState } from "@orchesh/db";
import {
  addHint, cleanHint, GUIDANCE_HEADING, guideWithHints, HINT_CHARS, hintHasSecret, hintHasValue, hintMayResume, hintOkOnSecretPage, isUserGate, keepHint,
  MAX_HINTS, pageHasSecret, reopenHint, ruleAskDue, steerState, steerWay, steerWords, takeHint,
} from "./hints";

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
  assert.equal(guideWithHints(undefined, ["click chat"]), `${GUIDANCE_HEADING}\n- click chat`);
  assert.equal(guideWithHints("the guide", ["x"]), `${GUIDANCE_HEADING}\n- x\n\nthe guide`);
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

// Every key and token below is made up (random-looking filler), not a real credential.
test("hintHasSecret G4: OTPs, verification codes, API keys, bearer tokens and long random tokens are refused", () => {
  for (const h of [
    "otp is 123456", "OTP: 4821", "the otp 98765432", "verification code 556677", "sms code: 1234", "code is 8642",
    "code=13579", "one time password 246810", "password is hunter", "pwd: abc", "pwd:Tiger@123",
    "use key sk-ant-api03-AbCdEfGh12345678", "key sk-proj-ABCDEFGHijklmnop1234", "token ghp_ABCDEFGHIJKLMNOPQRSTuvwx1234",
    "send header Bearer eyJhbGciOi.eyJzdWIiOjEy.c2lnbmF0dXJl", "Authorization: bearer abcd1234efgh",
    "paste 0123456789abcdef0123456789abcdef in the box", "secret aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF",
  ]) assert.equal(hintHasSecret(h), true, h);
  for (const h of [
    "click the verification code box", "enter the code from the sms", "use HSN code 8471", "the code is sent, wait",
    "use bearer authentication on that page", "ask for the otp then click next",
    "open https://services.example.invalid/returns/gstr1/2024/upload/summary",
    "go step-1-click-the-login-button-then-next-please", "row 3f2b8c1e-9a4d-4e7b-8c21-5d6e7f809a1b",
    "the task-runner is slow today",
  ]) assert.equal(hintHasSecret(h), false, h);
});

// Every key and token below is made up, not a real credential.
test("D-secret1: value NAMES (session.<name>, file.<name>) are references, not secrets; a real secret next to one is", () => {
  for (const h of [
    "session.mail_1", "send it to session.mail_1", JSON.stringify({ to: "session.mail_1" }), "Saved session.mail_1, session.mail_2 and session.mail_3.",
    JSON.stringify({ note: "session.demo_invoices_2", to: "session.client_email_1" }), "[session.pan_2] is in the box", "upload file.form_16_2024",
    "password is session.password_services_gst_gov_in", JSON.stringify({ password: "session.password_portal_1" }), "the pin is session.pin_1 then click next",
  ]) assert.equal(hintHasSecret(h), false, h);
  for (const h of [
    "send session.mail_1 with password Tiger@123", JSON.stringify({ to: "session.mail_1", note: "pwd=Tiger@123" }),
    "session.mail_1 otp is 482913", JSON.stringify({ to: "session.mail_1", key: "ghp_ABCDEFGHIJKLMNOPQRSTuvwx1234" }),
    "session.mail_1Tiger@123", "session.mail_1@x9#Tiger", "session.Tiger@123", "session.a.Tiger@123x",
    "paste session.mail_1 0123456789abcdef0123456789abcdef", "password: hunter2 for session.mail_1", "SESSION.MAIL_1Tiger#9", "session.Abc1_x",
  ]) assert.equal(hintHasSecret(h), true, h);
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

// M10 I3: guidance is taken in every live state. Stuck (no R4 gate): it resumes the step. Running, waiting at a gate,
// a field review, a value ask, a site rule, an outside page, or paused: it is kept for the rest of the run. Ended,
// finishing and replay runs: not live.
test("I3 steerWay: resume on a stuck step, reopen at the field review, keep in every other live state, no when not live", () => {
  const at = (phase: string | undefined, status = "running", openGate: string | null = null, mode = "training") => steerWay({ mode, status, phase, openGate });
  assert.equal(at("stuck", "waiting_human"), "resume");
  assert.equal(at("stuck", "waiting_human", "BLOCKED"), "resume");
  assert.equal(at("stuck", "waiting_human", "OTP"), "keep", "an R4 gate is never resumed by words");
  for (const phase of ["explore", "ask", "rule", "away"]) assert.equal(at(phase), "keep", phase);
  assert.equal(at("explore", "queued"), "keep");
  assert.equal(at("gate", "waiting_human", "LOGIN"), "keep", "at a login gate: kept for after it");
  assert.equal(at("review", "ready_to_submit"), "reopen", "field review before the final submit: the words send the run back to work (owner 6 Dec)");
  assert.equal(at("ask", "waiting_human"), "keep", "waiting for a value: kept");
  assert.equal(at("explore", "paused"), "keep", "paused: kept, used on resume");
  assert.equal(at("stuck", "paused"), "keep", "paused: never resumed by words");
  for (const phase of ["finishing", "done", undefined]) assert.equal(at(phase), "no", String(phase));
  for (const status of ["done", "failed", "stopped"]) assert.equal(at("explore", status), "no", status);
  assert.equal(at("explore", "running", null, "replay"), "no");
  assert.equal(at("stuck", "waiting_human", null, "prepare"), "no");
});

test("I3 steerState and steerWords: what the caller tells the user", () => {
  assert.equal(steerState("running"), "running");
  assert.equal(steerState("queued"), "running");
  assert.equal(steerState("waiting_human"), "waiting");
  assert.equal(steerState("ready_to_submit"), "waiting");
  assert.equal(steerState("paused"), "paused");
  assert.match(steerWords("running"), /next step/);
  assert.match(steerWords("waiting"), /after your step/);
  assert.match(steerWords("paused"), /resume/);
});

test("I3 keepHint: kept for the next explorer call, newest last, a fresh try budget while it explores", () => {
  const tr: TrainingLoopState = { steps: [], domains: [], phase: "explore", tries: 2, acts: 7, nextNo: 3, idle: { n: 3, sig: "p", saved: 2 }, hints: ["old"] };
  keepHint(tr, "open the chat below the search bar");
  assert.deepEqual(tr.hints, ["old", "open the chat below the search bar"]);
  assert.equal(tr.tries, 0);
  assert.equal(tr.idle, undefined);
  assert.equal(tr.ruleAsk, "open the chat below the search bar", "offered as a rule once a later step works");
  assert.equal(tr.ruleAskFrom, 7, "only an act sent after the hint counts");
  // At a gate: the hint is kept; the gate's state is not touched.
  const g: TrainingLoopState = { steps: [], domains: [], phase: "gate", tries: 1, acts: 4, nextNo: 2, gate: { kind: "LOGIN", sig: "s", stepId: "s02" } };
  keepHint(g, "after login open the inbox");
  assert.equal(g.phase, "gate");
  assert.equal(g.tries, 1);
  assert.deepEqual(g.gate, { kind: "LOGIN", sig: "s", stepId: "s02" });
  assert.deepEqual(g.hints, ["after login open the inbox"]);
});

test("I3 guideWithHints: the newest line is the user's latest instruction and outranks the plan", () => {
  const g = guideWithHints(undefined, ["a", "b"])!;
  assert.match(GUIDANCE_HEADING, /latest instruction/);
  assert.match(GUIDANCE_HEADING, /outranks your own plan/);
  assert.ok(g.endsWith("- a\n- b"));
});

test("I3 hintOkOnSecretPage: on a page with a password field, a one- or two-word message is not taken (it may be the password)", () => {
  assert.equal(hintOkOnSecretPage("hunter22"), false);
  assert.equal(hintOkOnSecretPage("Tiger 123"), false);
  assert.equal(hintOkOnSecretPage("use the second account"), true);
});

test("I6 ruleAskDue: not for an act sent before the hint; each hint asked at most once per run (a forgotten one never again)", () => {
  const tr: TrainingLoopState = { steps: [], domains: [], phase: "explore", tries: 0, acts: 3, nextNo: 2 };
  keepHint(tr, "search the name first");
  assert.equal(ruleAskDue(tr, 3), undefined, "act a3 was in flight before the hint");
  assert.equal(tr.ruleAsk, "search the name first", "still waiting for a step after the hint");
  assert.equal(ruleAskDue(tr, 4), "search the name first");
  assert.equal(ruleAskDue(tr, 5), undefined);
  // The user said [forget]; the same hint again in this run is kept but not asked about again.
  keepHint(tr, "search the name first");
  assert.equal(ruleAskDue(tr, 6), undefined);
  assert.equal(tr.ruleAsk, undefined);
  // A new hint is asked about.
  keepHint(tr, "open the top result");
  assert.equal(ruleAskDue(tr, 9), "open the top result");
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

test("reopenHint: at the field review the words become guidance, the run explores again and may retype (owner 6 Dec)", () => {
  const tr = { phase: "review", steps: [], domains: [], acts: 2, nextNo: 3, tries: 1, gate: { kind: "SUBMIT", sig: "x", stepId: "s03" },
    recent: [{ key: "TYPE|textbox|box|session.message_text" }] } as unknown as Parameters<typeof reopenHint>[0];
  assert.equal(reopenHint(tr, "type it again"), true);
  assert.equal(tr.phase, "explore");
  assert.equal(tr.gate, undefined);
  assert.deepEqual(tr.recent, [], "the loop guard forgets the TYPE so it may run again");
  assert.equal(tr.hints?.at(-1), "type it again");
  assert.equal(reopenHint(tr, "again"), false, "only from the field review");
});

test("D-rev22 (1): reopenHint at the SUBMIT wait only for a redo (atGate); another gate or plain words keep the wait", () => {
  const at = (kind: string) => ({ phase: "gate", gate: { kind }, hints: [], acts: 4, tries: 1, recent: [] }) as unknown as Parameters<typeof reopenHint>[0];
  const submit = at("SUBMIT");
  assert.equal(reopenHint(submit, "do the last step again", { atGate: true }), true);
  assert.equal(submit.phase, "explore");
  assert.equal(submit.gate, undefined);
  assert.equal(reopenHint(at("SUBMIT"), "do the last step again"), false, "no redo: the wait stays (R4)");
  assert.equal(reopenHint(at("OTP"), "do the last step again", { atGate: true }), false, "never at a user gate");
});
