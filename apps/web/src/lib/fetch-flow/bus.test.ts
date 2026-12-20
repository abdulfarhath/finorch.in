/** D-fetchflow1: the fetch bus keeps events per user, replays them, and keeps retry data only for a failed fetch. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchEvent } from "@orchesh/shared";
import { KEEP_MS, makeFetchBus, newFetchId } from "./bus";

const start = (id: string): FetchEvent => ({ type: "start", id, chatId: null, source: "outlook", app: "Outlook", at: 0 });

test("events go to the user's own listeners only, and are replayed", () => {
  const bus = makeFetchBus();
  const mine: FetchEvent[] = [];
  const theirs: FetchEvent[] = [];
  const off = bus.subscribe("u1", (e) => mine.push(e));
  bus.subscribe("u2", (e) => theirs.push(e));
  bus.emit("u1", start("f_aaaaaa"));
  bus.emit("u1", { type: "item", id: "f_aaaaaa", unit: "mail", title: "a" });
  // another user cannot add to u1's fetch
  bus.emit("u2", { type: "item", id: "f_aaaaaa", unit: "mail", title: "x" });
  assert.equal(mine.length, 2);
  assert.equal(theirs.length, 0);
  assert.equal(bus.recent("u1").length, 2);
  assert.equal(bus.recent("u2").length, 0);
  assert.equal(bus.running("u1"), true);
  bus.emit("u1", { type: "done", id: "f_aaaaaa", at: 1 });
  assert.equal(bus.running("u1"), false);
  off();
  bus.emit("u1", start("f_bbbbbb"));
  assert.equal(mine.length, 3);
});

test("a bad event is dropped", () => {
  const bus = makeFetchBus();
  bus.emit("u1", { type: "start", id: "no", chatId: null, source: "outlook", app: "Outlook", at: 0 });
  bus.emit("u1", { type: "item", id: "f_cccccc", unit: "mail", title: "no start" });
  assert.equal(bus.recent("u1").length, 0);
});

test("retry data: only for the owner's failed fetch; old records go", () => {
  let t = 0;
  const bus = makeFetchBus(() => t);
  const rec = { tool: "outlook.list_unread", input: { max: 3 }, chatId: "c", sessionId: "s" };
  bus.emit("u1", start("f_dddddd"));
  bus.keepRetry("u1", "f_dddddd", rec);
  assert.equal(bus.retryOf("u1", "f_dddddd"), null, "not failed yet");
  bus.emit("u1", { type: "error", id: "f_dddddd", why: "failed", retry: true, at: 1 });
  assert.deepEqual(bus.retryOf("u1", "f_dddddd"), rec);
  assert.equal(bus.retryOf("u2", "f_dddddd"), null);
  // the retry's start drops the failed record
  bus.emit("u1", { type: "start", id: "f_eeeeee", chatId: null, source: "outlook", app: "Outlook", at: 2, retryOf: "f_dddddd" });
  assert.equal(bus.retryOf("u1", "f_dddddd"), null);
  t = KEEP_MS + 10;
  assert.equal(bus.recent("u1").length, 0);
});

test("fetch ids fit the event schema", () => {
  assert.match(newFetchId(), /^f_[A-Za-z0-9_-]{16}$/);
});
