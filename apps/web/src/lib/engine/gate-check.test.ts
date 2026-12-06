// D-rev11: the snapshot after a gate's continue. The gate is done only when its page is gone; a login page that came
// back (failed sign-in that cleared the user name: fill-first) keeps the gate open and saves no step (R4).
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl, Snapshot } from "@orchesh/snapshot";
import { afterGate } from "./gate-check";

const snap = (page_sig: string, els: Omit<SnapEl, "id">[]): Snapshot =>
  ({ page_sig, url_path: "/login", els: els.map((e, id) => ({ id, ...e })), text_hashes: [] });
const pass: Omit<SnapEl, "id"> = { role: "textbox", label: "Password", secret: true };
const signIn: Omit<SnapEl, "id"> = { role: "button", label: "Sign in" };
const gate = { kind: "LOGIN", sig: "L" };

test("D-rev11 failed sign-in that cleared the user name (fill-first page): the gate stays, nothing is saved", () => {
  const back = snap("L2", [{ role: "error", label: "Wrong password" }, { role: "textbox", label: "User name", state: "empty" }, pass, signIn]);
  const r = afterGate(gate, back);
  assert.equal(r.t, "reopen");
  assert.equal(r.t === "reopen" && r.kind, "LOGIN");
  assert.equal(r.t === "reopen" && r.announce, true, "the extension does not open a fill-first gate by itself: tell it");
});

test("D-rev11 same gate page again (not fill-first): reopen as before, the extension's detector opens its own", () => {
  const same = snap("L", [{ role: "textbox", label: "User name", state: "filled" }, pass, signIn]);
  const r = afterGate(gate, same);
  assert.deepEqual(r.t === "reopen" && [r.kind, r.announce], ["LOGIN", false]);
});

test("D-rev11 signed in: no gate on the next page -> done, no next gate", () => {
  const r = afterGate(gate, snap("I", [{ role: "link", label: "Inbox" }, { role: "button", label: "Compose" }]));
  assert.deepEqual(r, { t: "done" });
});

test("D-rev11 login -> OTP page: the LOGIN step is done and the OTP gate follows", () => {
  const r = afterGate(gate, snap("O", [{ role: "textbox", label: "Enter OTP", state: "empty" }, { role: "button", label: "Verify" }]));
  assert.equal(r.t, "done");
  assert.equal(r.t === "done" && r.next, "OTP");
});

test("D-rev11 a fill-first page of another kind (captcha form after the login) is not this gate: done", () => {
  const r = afterGate(gate, snap("F", [{ role: "textbox", label: "PAN", state: "empty" }, { role: "textbox", label: "Enter captcha", state: "empty" }]));
  assert.deepEqual(r, { t: "done" });
});
