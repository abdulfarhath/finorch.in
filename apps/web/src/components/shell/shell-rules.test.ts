/**
 * M4 W6: the extension status is loud only when broken. (U9, D-165: the right panel and its tests are gone.)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { extLevel, focusLeft, tokens } from "./shell-rules";

test("extension status: quiet when fine, banner when broken", () => {
  const quiet = { connected: "Extension connected.", connecting: "Connecting the extension…" };
  assert.equal(extLevel("", quiet), "none");
  assert.equal(extLevel("Extension connected.", quiet), "ok");
  assert.equal(extLevel("Connecting the extension…", quiet), "connecting");
  assert.equal(extLevel("Extension not found in this browser: install it.", quiet), "broken");
  assert.equal(extLevel("Could not connect the extension: too many tries.", quiet), "broken");
});

test("tokens format", () => {
  assert.deepEqual(tokens(1_240_000), { value: "1.24", unit: "m" });
  assert.deepEqual(tokens(4_500), { value: "4.5", unit: "k" });
  assert.deepEqual(tokens(12), { value: "12", unit: "" });
});

test("review fix 10: the account menu closes when focus leaves it", () => {
  const inside = {} as Node;
  const box = { contains: (n: Node | null) => n === inside };
  assert.equal(focusLeft(box, inside), false);
  assert.equal(focusLeft(box, {} as Node), true);
  assert.equal(focusLeft(box, null), false, "a click on plain text in the menu: the outside-click handler decides");
});
