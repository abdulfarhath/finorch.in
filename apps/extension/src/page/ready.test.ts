// B3: the readiness wait on a simulated clock (no real time passes).
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUSY_CAP_MS, POLL_MS, QUIET_CAP_MS, QUIET_MS, waitReady, type ReadyClock } from "./ready.ts";

/** A clock that only moves when something sleeps. */
export function simClock(): ReadyClock & { t: number } {
  const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
  return c;
}

test("a fast page is ready one quiet window after its last change", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, lastChange: () => 20 }, c);
  assert.equal(r.why, "quiet");
  assert.ok(r.ms >= QUIET_MS && r.ms < 300, `ready in ${r.ms} ms`);
});

test("a page that did not change lately is ready at once", async () => {
  const c = simClock();
  c.t = 10_000;
  const r = await waitReady({ loading: () => false, lastChange: () => 0 }, c);
  assert.equal(r.ms, 0);
});

test("a slow page that is still loading is waited for, then judged quiet from the moment it stopped", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => c.t < 2000, lastChange: () => 2100 }, c);
  assert.equal(r.why, "quiet");
  assert.ok(r.ms >= 2100 + QUIET_MS, `waited for the late content: ${r.ms} ms`);
});

test("requests in flight hold the wait", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, netBusy: () => (c.t < 1500 ? 2 : 0), lastChange: () => 0 }, c);
  assert.ok(r.ms >= 1500 + QUIET_MS - POLL_MS, `${r.ms}`); // the busy end is seen at most one poll late
});

test("a page that never stops changing is given up on at the quiet cap", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, lastChange: () => c.t }, c);
  assert.equal(r.why, "quiet_cap");
  assert.ok(r.ms >= QUIET_CAP_MS && r.ms < QUIET_CAP_MS + 100, `${r.ms}`);
});

test("a page that never finishes loading is given up on at the busy cap", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => true, lastChange: () => 0 }, c);
  assert.equal(r.why, "busy_cap");
  assert.ok(r.ms >= BUSY_CAP_MS && r.ms < BUSY_CAP_MS + 100, `${r.ms}`);
});
