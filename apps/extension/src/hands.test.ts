// M12 J3 / J4: the worker's match of the approved element and the password box on a fresh local look.
import { test } from "node:test";
import assert from "node:assert/strict";
import { scanGates, type SnapEl, type Snapshot } from "@orchesh/snapshot";
import { approveTargetIn, secretBoxIn } from "./hands.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { abortedClick, loginFilledHere, mayApprovedClick, mayFillSecretHere } from "./page/click-check.ts";

const page = (els: Omit<SnapEl, "id">[], sig = "0123456789abcdef"): Snapshot => ({ page_sig: sig, url_path: "/", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });

test("J3: the approved Submit is clicked only on the same page, by its role + label", () => {
  const s = page([{ role: "textbox", label: "Name", state: "filled" }, { role: "button", label: "Submit" }]);
  const scan = scanGates(s);
  assert.deepEqual(approveTargetIn(s, scan, { role: "button", label: "Submit" }, s.page_sig), { id: 1 });
  assert.deepEqual(approveTargetIn(s, scan, { role: "button", label: "Submit" }, "fedcba9876543210"), { failure: "page_changed" });
  assert.deepEqual(approveTargetIn(s, scan, { role: "button", label: "Send" }, s.page_sig), { failure: "not_found" });
});

test("J3: two matching elements, or a PAYMENT control under the same words, are never clicked", () => {
  const two = page([{ role: "button", label: "Submit" }, { role: "button", label: "Submit" }]);
  assert.deepEqual(approveTargetIn(two, scanGates(two), { role: "button", label: "Submit" }, two.page_sig), { failure: "not_found" });
  const pay = page([{ role: "button", label: "Pay now" }]);
  assert.deepEqual(approveTargetIn(pay, scanGates(pay), { role: "button", label: "Pay now" }, pay.page_sig), { failure: "refused" });
  const plain = page([{ role: "button", label: "Next" }]);
  assert.deepEqual(approveTargetIn(plain, scanGates(plain), { role: "button", label: "Next" }, plain.page_sig), { failure: "refused" }, "not a SUBMIT control");
});

test("J3: a message site's Send (guarded SUBMIT) is approvable", () => {
  const s = page([{ role: "textbox", label: "Message", state: "filled" }, { role: "button", label: "Send" }]);
  assert.deepEqual(approveTargetIn(s, scanGates(s), { role: "button", label: "Send" }, s.page_sig), { id: 1 });
});

test("J3: the content script's own label check refuses every gate kind but SUBMIT", () => {
  assert.equal(mayApprovedClick("SUBMIT"), true);
  assert.equal(mayApprovedClick(undefined), true);
  for (const k of ["PAYMENT", "OTP", "CAPTCHA", "LOGIN", "DSC", "EVC", "AADHAAR", "GSK"]) assert.equal(mayApprovedClick(k), false, k);
});

test("J4: the one password box of a login page is found; an OTP box or two password boxes are not filled", () => {
  const login = page([{ role: "textbox", label: "User name", state: "filled" }, { role: "textbox", label: "Password", secret: true }, { role: "button", label: "Login" }]);
  assert.deepEqual(secretBoxIn(login, scanGates(login), login.page_sig), { id: 1 });
  assert.deepEqual(secretBoxIn(login, scanGates(login), "fedcba9876543210"), { failure: "page_changed" });
  const otp = page([{ role: "textbox", label: "Enter OTP", secret: true }, { role: "button", label: "Verify" }]);
  assert.deepEqual(secretBoxIn(otp, scanGates(otp), otp.page_sig), { failure: "not_found" });
  const signup = page([{ role: "textbox", label: "Password", secret: true }, { role: "textbox", label: "Confirm password", secret: true }, { role: "button", label: "Sign up" }]);
  assert.deepEqual(secretBoxIn(signup, scanGates(signup), signup.page_sig), { failure: "not_found" });
});

// ── D-rev12: review fixes ──────────────────────────────────────────────────────────────────────────────────────

const own = (p: string) => readFileSync(join(import.meta.dirname, p), "utf8");

test("D-rev12 (1): the password is typed only in the top frame of the login page's own host", () => {
  assert.equal(mayFillSecretHere({ top: true, hostname: "b.example.in" }, "b.example.in"), true);
  assert.equal(mayFillSecretHere({ top: true, hostname: "a.example.in" }, "b.example.in"), false, "another host");
  assert.equal(mayFillSecretHere({ top: false, hostname: "b.example.in" }, "b.example.in"), false, "an iframe");
  assert.equal(mayFillSecretHere({ top: true, hostname: "" }, ""), false);
  const bg = own("background.ts");
  const fill = bg.slice(bg.indexOf("async function onSecretFill"), bg.indexOf("setOpenHandler("));
  assert.match(fill, /part\.frameId === 0/, "the worker sends the fill to the top frame only");
  assert.match(fill, /host: f\.host/, "the worker passes the host on");
  const ex = own("page/execute.ts");
  const sf = ex.slice(ex.indexOf("function secretFill("), ex.indexOf("function onHandsMessage("));
  assert.match(sf, /mayFillSecretHere\(\{ top: window === window\.top, hostname: location\.hostname \}, req\.host\)/);
});

test("D-rev12 (4): a stop after the press is no 'aborted' (the AI would click again): ok with the way pressed", () => {
  assert.deepEqual(abortedClick(undefined), { ok: false, failure: "aborted" });
  assert.deepEqual(abortedClick("pointer"), { ok: true, way: "pointer" });
  const ex = own("page/execute.ts");
  const click = ex.slice(ex.indexOf("async function click(el: Element)"), ex.indexOf("/** A rich-text editor framework"));
  assert.doesNotMatch(click, /fail\("aborted"\)/, "every stop goes through abortedClick(pressed)");
  assert.equal((click.match(/if \(inFlight\.aborted\) return abortedClick\(pressed\);/g) ?? []).length, 3);
});

test("D-rev12 (6): only a button or a link is an approved click (a declaration checkbox stays the user's)", () => {
  const s = page([{ role: "checkbox", label: "I declare that the details are true" }, { role: "button", label: "Submit" }]);
  const scan = scanGates(s);
  const r = approveTargetIn(s, scan, { role: "checkbox", label: "I declare that the details are true" }, s.page_sig);
  assert.equal("id" in r, false);
});

test("D-free (8 Dec): Pay stays the owner's: an approved click never goes to a PAYMENT control, OTP, captcha or the rest", () => {
  const pay = page([{ role: "button", label: "Pay now" }]);
  assert.deepEqual(approveTargetIn(pay, scanGates(pay), { role: "button", label: "Pay now" }, pay.page_sig), { failure: "refused" });
  const otp = page([{ role: "textbox", label: "Enter OTP", state: "empty" }, { role: "button", label: "Verify OTP" }]);
  assert.deepEqual(approveTargetIn(otp, scanGates(otp), { role: "button", label: "Verify OTP" }, otp.page_sig), { failure: "refused" });
  for (const k of ["PAYMENT", "OTP", "CAPTCHA", "LOGIN", "DSC", "EVC", "AADHAAR", "GSK"]) assert.equal(mayApprovedClick(k), false, k);
});

test("send-word: an arrow the owner's words named is clicked only next to a filled box; payment and far controls stay refused", () => {
  const s = page([{ role: "heading", label: "chinnu" }, { role: "button", key: "compose-btn" }, { role: "textbox", label: "Type a message", state: "filled" }]);
  // `scanGates` marks nothing here (the arrow sits BEFORE the box): the check is the shared `sendControlOk`.
  assert.deepEqual(approveTargetIn(s, scanGates(s), { role: "button", key: "compose-btn" }, s.page_sig), { id: 1 });
  const pay = page([{ role: "textbox", label: "Type a message", state: "filled" }, { role: "button", label: "Pay now" }]);
  assert.deepEqual(approveTargetIn(pay, scanGates(pay), { role: "button", label: "Pay now" }, pay.page_sig), { failure: "refused" });
  const far = page([{ role: "button", key: "k" }, { role: "text", label: "t" }, { role: "button", label: "a" }, { role: "button", label: "b" }, { role: "button", label: "c" }, { role: "button", label: "d" }, { role: "textbox", label: "Type a message", state: "filled" }]);
  assert.deepEqual(approveTargetIn(far, scanGates(far), { role: "button", key: "k" }, far.page_sig), { failure: "refused" });
  const empty = page([{ role: "button", key: "k" }, { role: "textbox", label: "Type a message", state: "empty" }]);
  assert.deepEqual(approveTargetIn(empty, scanGates(empty), { role: "button", key: "k" }, empty.page_sig), { failure: "refused" });
});

// ── D-stop: code's own Login press after the saved password ─────────────────────────────────────────────────────────
import { loginTargetIn } from "./hands.ts";
import { scanGates as scanOf } from "@orchesh/snapshot";

test("D-stop: a LOGIN press is allowed only on code's own login path; the page checks the top frame and one filled password box", () => {
  assert.equal(mayApprovedClick("LOGIN", true), true);
  assert.equal(mayApprovedClick("LOGIN"), false, "a [Yes] never presses Login");
  for (const k of ["PAYMENT", "OTP", "CAPTCHA", "DSC", "EVC", "AADHAAR", "GSK"]) assert.equal(mayApprovedClick(k, true), false, k);
  assert.equal(loginFilledHere({ top: true, passwordLengths: [8] }), true);
  assert.equal(loginFilledHere({ top: false, passwordLengths: [8] }), false, "never in a child frame");
  assert.equal(loginFilledHere({ top: true, passwordLengths: [0] }), false, "the box is empty: the fill did not land");
  assert.equal(loginFilledHere({ top: true, passwordLengths: [8, 8] }), false, "two password boxes: sign up");
});

test("D-stop: loginTargetIn matches only findLoginControl's button on the same page with no captcha", () => {
  const els = [
    { id: 0, role: "textbox", label: "User name", state: "filled" },
    { id: 1, role: "textbox", label: "Password", secret: true },
    { id: 2, role: "button", label: "Login" },
  ] as const;
  const snap = { page_sig: "0123456789abcdef", url_path: "/login", text_hashes: [], els: els.map((e) => ({ ...e })) } as never;
  const scan = scanOf(snap);
  assert.deepEqual(loginTargetIn(snap, scan, { role: "button", label: "Login" }, "0123456789abcdef"), { id: 2 });
  assert.deepEqual(loginTargetIn(snap, scan, { role: "button", label: "Login" }, "fedcba9876543210"), { failure: "page_changed" });
  assert.deepEqual(loginTargetIn(snap, scan, { role: "button", label: "Sign up" }, "0123456789abcdef"), { failure: "refused" });
  const withCaptcha = { page_sig: "0123456789abcdef", url_path: "/login", text_hashes: [], els: [...els.slice(0, 2), { id: 2, role: "textbox", label: "Type the characters shown in the image", state: "empty" }, { id: 3, role: "button", label: "Login" }] } as never;
  assert.deepEqual(loginTargetIn(withCaptcha, scanOf(withCaptcha), { role: "button", label: "Login" }, "0123456789abcdef"), { failure: "not_found" }, "a captcha keeps the press the user's");
});
