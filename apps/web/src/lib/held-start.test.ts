import assert from "node:assert/strict";
import { test } from "node:test";
import { REPEAT_MS, sameStartAgain } from "./held-start";

const held = { input: { taskText: "search cats on www.youtube.com" }, at: 1_000_000 };

test("same task soon after: a repeat click", () => {
  assert.equal(sameStartAgain(held, "search cats on www.youtube.com", held.at + 2_000), true);
});

test("another order for the same site: not a repeat", () => {
  assert.equal(sameStartAgain(held, "open my history on www.youtube.com", held.at + 2_000), false);
});

test("same task after the window: not a repeat", () => {
  assert.equal(sameStartAgain(held, "search cats on www.youtube.com", held.at + REPEAT_MS), false);
});

test("nothing held: not a repeat", () => {
  assert.equal(sameStartAgain(null, "search cats on www.youtube.com"), false);
});
