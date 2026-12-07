import assert from "node:assert/strict";
import { test } from "node:test";
import { dropHeldStarts, heldStart, holdStart, REPEAT_MS, sameStartAgain } from "./held-start";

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

test("review fix 8: 'new task' drops the starts held in the old chat only (this user)", () => {
  holdStart("u1", "www.youtube.com", "c1", { taskText: "a" });
  holdStart("u1", "mail.google.com", "c2", { taskText: "b" });
  holdStart("u2", "www.amazon.in", "c1", { taskText: "c" });
  dropHeldStarts("u1", "c1");
  assert.equal(heldStart("u1", "www.youtube.com"), null);
  assert.ok(heldStart("u1", "mail.google.com", "c2"));
  assert.ok(heldStart("u2", "www.amazon.in", "c1"));
});

test("D-rev22 (4): hasHeldStartIn sees a start held in this chat only", async () => {
  const { hasHeldStartIn, holdStart, takeHeldStart } = await import("./held-start");
  holdStart("u-held", "site.test", "chat-a", { taskText: "x" });
  assert.equal(hasHeldStartIn("u-held", "chat-a"), true);
  assert.equal(hasHeldStartIn("u-held", "chat-b"), false);
  assert.equal(hasHeldStartIn("u-other", "chat-a"), false);
  takeHeldStart("u-held", "site.test", "chat-a");
  assert.equal(hasHeldStartIn("u-held", "chat-a"), false);
});
