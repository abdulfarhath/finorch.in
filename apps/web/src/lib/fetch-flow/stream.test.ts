/** D-fetchflow1: the fetch stream sends the user's recent events, then live ones, and ends when idle. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { FetchEvent } from "@orchesh/shared";
import { makeFetchBus } from "./bus";
import { fetchStreamHandler } from "./stream";

const start = (id: string): FetchEvent => ({ type: "start", id, chatId: null, source: "gmail", app: "Gmail", at: 0 });

async function readAll(res: Response): Promise<FetchEvent[]> {
  const text = await res.text();
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l) as FetchEvent);
}

test("401 without a user", async () => {
  const h = fetchStreamHandler({ userId: async () => null, bus: () => makeFetchBus() });
  assert.equal((await h(new Request("http://x/api/chat/fetches"))).status, 401);
});

test("recent events first, then live ones; another user's never; ends when idle", async () => {
  const bus = makeFetchBus();
  bus.emit("u1", start("f_111111"));
  bus.emit("u2", start("f_222222"));
  const h = fetchStreamHandler({ userId: async () => "u1", bus: () => bus, idleMs: 30, tickMs: 10 });
  const res = await h(new Request("http://x/api/chat/fetches"));
  assert.equal(res.headers.get("content-type"), "application/x-ndjson; charset=utf-8");
  setTimeout(() => {
    bus.emit("u1", { type: "item", id: "f_111111", unit: "mail", title: "a" });
    bus.emit("u2", { type: "item", id: "f_222222", unit: "mail", title: "b" });
    bus.emit("u1", { type: "done", id: "f_111111", at: 1 });
  }, 5);
  const got = await readAll(res);
  assert.deepEqual(got.map((e) => [e.type, e.id]), [["start", "f_111111"], ["item", "f_111111"], ["done", "f_111111"]]);
});

test("the stream stays open while a fetch runs", async () => {
  const bus = makeFetchBus();
  bus.emit("u1", start("f_333333"));
  const h = fetchStreamHandler({ userId: async () => "u1", bus: () => bus, idleMs: 10, tickMs: 5, maxMs: 200 });
  const t0 = Date.now();
  setTimeout(() => bus.emit("u1", { type: "done", id: "f_333333", at: 1 }), 80);
  const got = await readAll(await h(new Request("http://x/api/chat/fetches")));
  assert.ok(Date.now() - t0 >= 80);
  assert.equal(got.at(-1)?.type, "done");
});
