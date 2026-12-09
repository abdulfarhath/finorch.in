// Tests for the pure parts of the DOM-quiet wait, on fake mutation records: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ANIM_SEL, BREAKER_COOLDOWN_MS, BREAKER_PER_SEC, countsAsChange, createBreaker } from "./settle.ts";

/** A fake element: `inside` = it sits in a decoration region (spinner, carousel, ...). */
const elem = (inside: boolean) => ({ closest: (sel: string) => (sel === ANIM_SEL && inside ? {} : null) });
/** A fake text node: no `closest` of its own, only a parent element. */
const textNode = (inside: boolean) => ({ parentElement: elem(inside) });

test("a change inside a decoration region does not count", () => {
  assert.equal(countsAsChange([{ type: "childList", target: elem(true) }, { type: "attributes", target: elem(true) }]), false);
});

test("a change outside a decoration region counts", () => {
  assert.equal(countsAsChange([{ type: "attributes", target: elem(true) }, { type: "childList", target: elem(false) }]), true);
});

test("a text tick never counts", () => {
  assert.equal(countsAsChange([{ type: "characterData", target: textNode(false) }]), false);
});

test("a target with no closest is checked through its parent element", () => {
  assert.equal(countsAsChange([{ type: "childList", target: textNode(true) }]), false);
  assert.equal(countsAsChange([{ type: "childList", target: textNode(false) }]), true);
});

test("the decoration list covers spinners, loaders, carousels and live regions", () => {
  for (const part of ["spinner", "loader", "carousel", "skeleton", "[aria-live]", "canvas"]) assert.ok(ANIM_SEL.includes(part), part);
});

test("501 records in one second trip the breaker", () => {
  const tripped = createBreaker();
  assert.equal(tripped(500, 1000), false);
  assert.equal(tripped(1, 1500), true);
});

test("records are ignored until the cooldown ends, then counted again", () => {
  const tripped = createBreaker();
  tripped(501, 1000);
  assert.equal(tripped(1, 1000 + BREAKER_COOLDOWN_MS - 1), true);
  assert.equal(tripped(1, 1000 + BREAKER_COOLDOWN_MS), false);
});

test("a slow page never trips: the count starts again each second", () => {
  const tripped = createBreaker();
  for (let s = 0; s < 20; s++) assert.equal(tripped(BREAKER_PER_SEC, s * 1001), false);
});

// Lean tab: bounded work on a big, fast-mutating page.
import { SCAN_MAX, WINDOW_RECORD_CAP, createWindowCap } from "./settle.ts";

test("lean tab: a burst of 10 000 decoration records is scanned at most SCAN_MAX times", () => {
  let calls = 0;
  const target = { closest: () => (calls++, {}) };
  const records = Array.from({ length: 10_000 }, () => ({ type: "attributes", target }));
  assert.equal(countsAsChange(records), false);
  assert.ok(calls <= SCAN_MAX, `closest ran ${calls} times`);
});

test("lean tab: a real change at the head or the tail of a big burst is still seen", () => {
  const deco = { closest: () => ({}) };
  const real = { closest: () => null };
  const mk = (at: number) => Array.from({ length: 5000 }, (_, i) => ({ type: "childList", target: i === at ? real : deco }));
  assert.equal(countsAsChange(mk(3)), true, "head");
  assert.equal(countsAsChange(mk(4999)), true, "tail");
});

test("lean tab: the window cap trips once, then stays tripped", () => {
  const over = createWindowCap();
  assert.equal(over(WINDOW_RECORD_CAP), false);
  assert.equal(over(1), true);
  assert.equal(over(1), true);
});
