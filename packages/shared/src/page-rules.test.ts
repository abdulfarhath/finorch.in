import assert from "node:assert/strict";
import { test } from "node:test";
import { INPUT_TEXT_TYPES, mayPressEnterOn, statusNotLanded } from "./page-rules.ts";

test("Enter: only a text input in a form with no password box", () => {
  assert.equal(mayPressEnterOn({ isInput: true, type: "search", formHasPassword: false }), true);
  assert.equal(mayPressEnterOn({ isInput: true, type: "text", formHasPassword: true }), false, "a login form");
  assert.equal(mayPressEnterOn({ isInput: false, type: "text", formHasPassword: false }), false, "a textarea or an editor");
  assert.equal(mayPressEnterOn({ isInput: true, type: "checkbox", formHasPassword: false }), false);
  assert.ok(INPUT_TEXT_TYPES.has("email") && !INPUT_TEXT_TYPES.has("password"));
});

test("a 401, a 403 or a 3xx main document is not landed; 200, 404 and no status leave the other checks to decide", () => {
  for (const s of [401, 403, 300, 302, 399]) assert.equal(statusNotLanded(s), true, String(s));
  for (const s of [200, 204, 304, 404, 500, undefined]) assert.equal(statusNotLanded(s), false, String(s));
});
