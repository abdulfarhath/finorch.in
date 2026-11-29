// Tests for the ghost cursor plan (loop 8.7): pure, no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { planGhost, zGhostMessage } from "./ghost-cursor.ts";

const box = { left: 10.4, top: 20.6, width: 100.2, height: 30, right: 110.6, bottom: 50.6, x: 10.4, y: 20.6 };

test("the message carries a rectangle only", () => {
  const msg = planGhost(box, { gate: false, reducedMotion: false });
  assert.ok(msg);
  assert.deepEqual(Object.keys(msg).sort(), ["rect", "type"]);
  assert.deepEqual(Object.keys(msg.rect).sort(), ["h", "w", "x", "y"]);
  assert.deepEqual(msg.rect, { x: 10, y: 21, w: 100, h: 30 });
  // Anything more than the rectangle is refused by the schema (no label, no value, no page text).
  assert.equal(zGhostMessage.safeParse({ ...msg, label: "PAN" }).success, false);
  assert.equal(zGhostMessage.safeParse({ ...msg, rect: { ...msg.rect, text: "x" } }).success, false);
});

test("no cursor for a gate control", () => {
  assert.equal(planGhost(box, { gate: true, reducedMotion: false }), null);
});

test("no cursor under reduced motion", () => {
  assert.equal(planGhost(box, { gate: false, reducedMotion: true }), null);
});

test("no cursor for an empty or off-screen box", () => {
  assert.equal(planGhost({ ...box, width: 0 }, { gate: false, reducedMotion: false }), null);
  assert.equal(planGhost({ ...box, left: Number.NaN }, { gate: false, reducedMotion: false }), null);
});
