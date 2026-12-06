// D-rev11: the content script's trusted-input signal for auto-continue. A page script cannot fake `isTrusted`, so only
// the user's own keys, pointer presses, typing into a secret field and form submits count. Nothing of a value leaves.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSecretField, userInputOf } from "./user-input.ts";

const field = (attrs: Record<string, string>, value = "", tagName = "INPUT") => ({
  tagName,
  value,
  getAttribute: (n: string) => attrs[n] ?? null,
});

test("D-rev11 untrusted events (page script) never count", () => {
  for (const type of ["keydown", "pointerdown", "submit", "input"]) {
    assert.equal(userInputOf({ type, isTrusted: false, target: field({ type: "password" }, "x") }), undefined, type);
  }
});

test("D-rev11 trusted key / pointer = press; submit = submit", () => {
  assert.equal(userInputOf({ type: "keydown", isTrusted: true, target: null }), "press");
  assert.equal(userInputOf({ type: "pointerdown", isTrusted: true, target: null }), "press");
  assert.equal(userInputOf({ type: "submit", isTrusted: true, target: null }), "submit");
});

test("D-rev11 typing counts as proof only in a secret field that now holds text", () => {
  assert.equal(userInputOf({ type: "input", isTrusted: true, target: field({ type: "password" }, "x") }), "secret");
  assert.equal(userInputOf({ type: "input", isTrusted: true, target: field({ autocomplete: "one-time-code" }, "1") }), "secret");
  assert.equal(userInputOf({ type: "input", isTrusted: true, target: field({ type: "password" }, "") }), undefined, "emptied");
  assert.equal(userInputOf({ type: "input", isTrusted: true, target: field({ type: "search", name: "q" }, "abc") }), undefined, "search box");
  assert.equal(userInputOf({ type: "input", isTrusted: true, target: field({ type: "email", name: "user" }, "a") }), undefined, "user name");
});

test("D-rev11 secret field: password / passcode / OTP / captcha by type, autocomplete, name, id, label, placeholder", () => {
  assert.equal(isSecretField(field({ type: "password" })), true);
  assert.equal(isSecretField(field({ name: "otp1" })), true);
  assert.equal(isSecretField(field({ id: "captchaText" })), true);
  assert.equal(isSecretField(field({ "aria-label": "Security code" })), true);
  assert.equal(isSecretField(field({ placeholder: "Enter verification code" })), true);
  assert.equal(isSecretField(field({ type: "text", name: "username" })), false);
  assert.equal(isSecretField(field({ type: "password" }, "", "DIV")), false, "only input fields");
  assert.equal(isSecretField(null), false);
});
