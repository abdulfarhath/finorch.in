/**
 * M4 W6: the extension status is loud only when broken. (U9, D-165: the right panel and its tests are gone.)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { escapeIsOurs, extLevel, focusLeft, tokens } from "./shell-rules";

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

// D-rev18 (4): the chats list and the header popover listen for Esc on the document; they must not take an Esc that
// another control used, or that was pressed while focus is somewhere else on the page.
test("D-rev18: Esc is ours only when not used already and focus is inside our box", () => {
  const inside = {} as Node;
  const box = { contains: (n: Node | null) => n === inside };
  const esc = { key: "Escape", defaultPrevented: false };
  assert.equal(escapeIsOurs(esc, inside, [box]), true);
  assert.equal(escapeIsOurs({ ...esc, defaultPrevented: true }, inside, [box]), false, "another control used it");
  assert.equal(escapeIsOurs(esc, {} as Node, [box]), false, "focus is elsewhere (the order box …)");
  assert.equal(escapeIsOurs(esc, null, [box]), false);
  assert.equal(escapeIsOurs({ ...esc, key: "Enter" }, inside, [box]), false);
  assert.equal(escapeIsOurs(esc, inside, [null, box]), true, "a box not mounted is skipped");
});
