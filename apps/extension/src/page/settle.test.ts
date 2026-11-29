// Tests for the pure parts of the DOM-quiet wait, on fake mutation records: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ANIM_SEL, countsAsChange } from "./settle.ts";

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
