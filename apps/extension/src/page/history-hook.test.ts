// Tests for the MAIN-world history hook, on a fake history object: no browser needed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hookHistory, isNavMessage, NAV_MSG, navMessage } from "./history-hook.ts";

function fakeHistory() {
  const calls: { fn: string; self: unknown; args: unknown[] }[] = [];
  const h = {
    pushState(this: unknown, ...args: unknown[]) { calls.push({ fn: "push", self: this, args }); return "pushed"; },
    replaceState(this: unknown, ...args: unknown[]) { calls.push({ fn: "replace", self: this, args }); return "replaced"; },
  };
  return { h, calls };
}

test("the wrapper calls the original with the same this and arguments, and returns its result", () => {
  const { h, calls } = fakeHistory();
  hookHistory(h, () => undefined);
  assert.equal(h.pushState({ a: 1 }, "", "/next"), "pushed");
  assert.equal(h.replaceState(null, "", "/other"), "replaced");
  assert.deepEqual(calls, [
    { fn: "push", self: h, args: [{ a: 1 }, "", "/next"] },
    { fn: "replace", self: h, args: [null, "", "/other"] },
  ]);
});

test("each call posts one message, after the original ran", () => {
  const { h, calls } = fakeHistory();
  const seen: number[] = [];
  hookHistory(h, () => seen.push(calls.length));
  h.pushState(null, "", "/a");
  h.replaceState(null, "", "/b");
  assert.deepEqual(seen, [1, 2]);
});

test("a failing post never breaks the page's own call", () => {
  const { h } = fakeHistory();
  hookHistory(h, () => { throw new Error("boom"); });
  assert.equal(h.pushState(null, "", "/a"), "pushed");
});

test("hooking twice wraps once", () => {
  const { h } = fakeHistory();
  let posts = 0;
  hookHistory(h, () => posts++);
  hookHistory(h, () => posts++);
  h.pushState(null, "", "/a");
  assert.equal(posts, 1);
});

test("the message carries no data and is recognised; other messages are not", () => {
  assert.deepEqual(navMessage(), { [NAV_MSG]: 1 });
  assert.equal(isNavMessage(navMessage()), true);
  for (const other of [null, undefined, "x", 1, {}, { [NAV_MSG]: 2 }, { type: "nav" }]) assert.equal(isNavMessage(other), false);
});
