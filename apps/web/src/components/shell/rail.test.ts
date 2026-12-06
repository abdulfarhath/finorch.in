/**
 * D-165 / U2 (owner, 6 Dec night): "chats" shrinks the menu to an icon rail and opens the chat list beside it; hovering
 * (or focusing) the rail shows the open menu again over the list, so another row can be picked; leaving closes that
 * overlay; Esc closes the overlay first, then the list.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { RAIL_CLOSED, railMode, railReduce, type RailState } from "./rail";

const open: RailState = { panel: true, peek: false };
const peek: RailState = { panel: true, peek: true };

test("closed: the open menu with names", () => {
  assert.deepEqual(RAIL_CLOSED, { panel: false, peek: false });
  assert.equal(railMode(RAIL_CLOSED), "open");
});

test("chats opens the list and shrinks the menu to the rail; chats again closes it", () => {
  assert.deepEqual(railReduce(RAIL_CLOSED, { type: "toggle" }), open);
  assert.equal(railMode(open), "rail");
  assert.deepEqual(railReduce(open, { type: "toggle" }), RAIL_CLOSED);
  assert.deepEqual(railReduce(peek, { type: "toggle" }), RAIL_CLOSED, "chats picked in the overlay closes the list");
});

test("hover on the rail shows the open menu over the list; leaving hides it again", () => {
  assert.deepEqual(railReduce(open, { type: "enter" }), peek);
  assert.equal(railMode(peek), "peek");
  assert.deepEqual(railReduce(peek, { type: "leave" }), open);
});

test("hover does nothing while the list is closed (the menu is open already)", () => {
  assert.deepEqual(railReduce(RAIL_CLOSED, { type: "enter" }), RAIL_CLOSED);
  assert.deepEqual(railReduce(RAIL_CLOSED, { type: "leave" }), RAIL_CLOSED);
});

test("Esc closes the overlay first, then the list", () => {
  assert.deepEqual(railReduce(peek, { type: "escape" }), open);
  assert.deepEqual(railReduce(open, { type: "escape" }), RAIL_CLOSED);
  assert.deepEqual(railReduce(RAIL_CLOSED, { type: "escape" }), RAIL_CLOSED);
});

test("wide screen: picking a chat keeps the list; picking another page closes it", () => {
  assert.deepEqual(railReduce(peek, { type: "pick", href: "/?chat=0f3a", wide: true }), open);
  assert.deepEqual(railReduce(open, { type: "pick", href: "/", wide: true }), open, "home is the chat");
  assert.deepEqual(railReduce(peek, { type: "pick", href: "/agents", wide: true }), RAIL_CLOSED);
  assert.deepEqual(railReduce(open, { type: "pick", href: "/settings", wide: true }), RAIL_CLOSED);
});

test("D-rev18 (1): phone: the list is a full-screen sheet, so any pick closes it (the chosen chat must show)", () => {
  assert.deepEqual(railReduce(open, { type: "pick", href: "/?chat=0f3a", wide: false }), RAIL_CLOSED);
  assert.deepEqual(railReduce(open, { type: "pick", href: "/", wide: false }), RAIL_CLOSED);
  assert.deepEqual(railReduce(RAIL_CLOSED, { type: "pick", href: "/agents", wide: false }), RAIL_CLOSED);
});

test("the same state object comes back when nothing changes (no extra render)", () => {
  assert.equal(railReduce(open, { type: "leave" }), open);
  assert.equal(railReduce(RAIL_CLOSED, { type: "enter" }), RAIL_CLOSED);
});
