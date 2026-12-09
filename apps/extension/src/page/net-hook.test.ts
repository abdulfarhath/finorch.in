// C3: the MAIN-world network hook on fakes (no browser): start / end are told, the page's own result is untouched, nothing of the request leaks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { hookNetwork, netMessage, readNetMessage, type NetWindow } from "./net-hook.ts";
import { capFor } from "./settle.ts";
import { ACT_CAP_MS, NAV_CAP_MS } from "./ready.ts";

test("fetch: start is told at the call, end when it settles (ok or error), and the page gets its own promise result", async () => {
  const seen: string[] = [];
  const win: NetWindow = { fetch: (async (u: string) => { if (u === "bad") throw new Error("x"); return "res"; }) as never };
  hookNetwork(win, (s, id) => seen.push(`${s ? "start" : "end"}${id}`));
  assert.equal(await (win.fetch as (u: string) => Promise<string>)("good"), "res");
  await assert.rejects((win.fetch as (u: string) => Promise<string>)("bad"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(seen, ["start1", "end1", "start2", "end2"]);
});

test("XMLHttpRequest.send: start at send, end at loadend; hooking twice wraps once; a throwing post never reaches the page", () => {
  const seen: string[] = [];
  const listeners: Record<string, () => void> = {};
  const proto = { send() { return "sent"; }, addEventListener(t: string, cb: () => void) { listeners[t] = cb; } };
  const win: NetWindow = { XMLHttpRequest: { prototype: proto as never } };
  hookNetwork(win, (s, id) => { seen.push(`${s ? "start" : "end"}${id}`); throw new Error("post failed"); });
  hookNetwork(win, () => seen.push("second hook"));
  assert.equal(win.XMLHttpRequest!.prototype.send.call(proto), "sent");
  listeners.loadend!();
  assert.deepEqual(seen, ["start1", "end1"]);
});

test("the message carries a number only; garbage is refused", () => {
  assert.deepEqual(readNetMessage(netMessage(true, 7)), { start: true, id: 7 });
  assert.deepEqual(readNetMessage(netMessage(false, 7)), { start: false, id: 7 });
  for (const bad of [null, "x", {}, { __orchesh_net: 1, id: "7" }, { __orchesh_net: 2, id: 1 }, { __orchesh_net: 1, id: NaN }]) assert.equal(readNetMessage(bad), undefined);
  assert.deepEqual(Object.keys(netMessage(true, 1)).sort(), ["__orchesh_net", "id", "s"]);
});

test("capFor: 0.8 s from the act's start, 3 s from a navigation or a fresh document, a stale mark starts a fresh act wait", () => {
  assert.deepEqual(capFor(1000, { actAt: 900 }), { capMs: ACT_CAP_MS, originMs: 900 });
  assert.deepEqual(capFor(1000, { actAt: 100, navAt: 950 }), { capMs: NAV_CAP_MS, originMs: 950 });
  assert.deepEqual(capFor(1000, { actAt: 990, navAt: 950 }), { capMs: ACT_CAP_MS, originMs: 990 });
  assert.deepEqual(capFor(1500, {}), { capMs: NAV_CAP_MS, originMs: 0 }, "a document that just loaded");
  assert.deepEqual(capFor(60_000, { actAt: 1000, navAt: 2000 }), { capMs: ACT_CAP_MS, originMs: 60_000 }, "old marks: a fresh wait from now");
  assert.deepEqual(capFor(60_000, {}), { capMs: ACT_CAP_MS, originMs: 60_000 });
});
