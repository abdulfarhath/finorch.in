/**
 * loop 8.3 (SPEC-2 §3.4 c): composer keys. Enter sends, Shift+Enter is a new line, "/" focuses the
 * order box only when no other field has focus, Esc leaves the box.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { boxKey, slashFocuses } from "./composer-keys.ts";

const k = (key: string, more: Partial<Parameters<typeof boxKey>[0]> = {}) => ({ key, ...more });

test("Enter sends", () => {
  assert.equal(boxKey(k("Enter")), "send");
});

test("Shift+Enter does not send (new line)", () => {
  assert.equal(boxKey(k("Enter", { shiftKey: true })), "none");
});

test("Enter while an input method is composing does not send", () => {
  assert.equal(boxKey(k("Enter", { isComposing: true })), "none");
});

test("Esc blurs the box", () => {
  assert.equal(boxKey(k("Escape")), "blur");
});

test("other keys do nothing", () => {
  assert.equal(boxKey(k("a")), "none");
  assert.equal(boxKey(k("/")), "none");
});

test('"/" focuses the box when nothing or a non-field has focus', () => {
  assert.equal(slashFocuses(k("/"), null), true);
  assert.equal(slashFocuses(k("/"), { tagName: "BODY" }), true);
  assert.equal(slashFocuses(k("/"), { tagName: "BUTTON" }), true);
});

test('"/" is ignored while another field has focus', () => {
  for (const tagName of ["INPUT", "TEXTAREA", "SELECT"]) assert.equal(slashFocuses(k("/"), { tagName }), false);
  assert.equal(slashFocuses(k("/"), { tagName: "DIV", isContentEditable: true }), false);
});

test('"/" with a modifier, or another key, does not focus', () => {
  assert.equal(slashFocuses(k("/", { ctrlKey: true }), null), false);
  assert.equal(slashFocuses(k("/", { metaKey: true }), null), false);
  assert.equal(slashFocuses(k("/", { altKey: true }), null), false);
  assert.equal(slashFocuses(k("a"), null), false);
});
