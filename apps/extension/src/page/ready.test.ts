// B3: the readiness wait on a simulated clock (no real time passes).
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACT_CAP_MS, NAV_CAP_MS, NET_AGE_MS, POLL_MS, QUIET_MS, waitReady, type ReadyClock } from "./ready.ts";
import { createNetTracker } from "./net-tracker.ts";

/** A clock that only moves when something sleeps. */
export function simClock(): ReadyClock & { t: number } {
  const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
  return c;
}

test("a fast page is ready one quiet window after its last change", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, lastChange: () => 20 }, c);
  assert.equal(r.why, "quiet");
  assert.ok(r.ms >= QUIET_MS && r.ms < 150, `ready in ${r.ms} ms`);
});

test("a page that did not change lately is ready at once", async () => {
  const c = simClock();
  c.t = 10_000;
  const r = await waitReady({ loading: () => false, lastChange: () => 0 }, c);
  assert.equal(r.ms, 0);
});

test("a slow page that is still loading is waited for (up to the navigation cap), then judged quiet from the moment it stopped", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => c.t < 2000, lastChange: () => 2100 }, c, { capMs: NAV_CAP_MS });
  assert.equal(r.why, "quiet");
  assert.ok(r.ms >= 2100 + QUIET_MS - POLL_MS, `waited for the late content: ${r.ms} ms`);
});

test("requests in flight hold the wait", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, netBusy: () => (c.t < 500 ? 2 : 0), lastChange: () => 0 }, c);
  assert.ok(r.ms >= 500 + QUIET_MS - POLL_MS && r.why === "quiet", `${r.ms}`); // the busy end is seen at most one poll late
});

test("a page that never stops changing is given up on at the act cap", async () => {
  const c = simClock();
  const r = await waitReady({ loading: () => false, lastChange: () => c.t }, c);
  assert.equal(r.why, "quiet_cap");
  assert.ok(r.ms >= ACT_CAP_MS && r.ms < ACT_CAP_MS + 50, `${r.ms}`);
});

test("a page that never finishes loading is given up on at the navigation cap, a busy act at the act cap", async () => {
  const c = simClock();
  const nav = await waitReady({ loading: () => true, lastChange: () => 0 }, c, { capMs: NAV_CAP_MS });
  assert.equal(nav.why, "busy_cap");
  assert.ok(nav.ms >= NAV_CAP_MS && nav.ms < NAV_CAP_MS + 50, `${nav.ms}`);
  const c2 = simClock();
  const act = await waitReady({ loading: () => false, netBusy: () => 1, lastChange: () => 0 }, c2);
  assert.equal(act.why, "busy_cap");
  assert.ok(act.ms >= ACT_CAP_MS && act.ms < ACT_CAP_MS + 50, `${act.ms}`);
});

test("the cap counts from the act's start: an act that began 700 ms ago leaves at most 100 ms", async () => {
  const c = simClock();
  c.t = 700;
  const r = await waitReady({ loading: () => false, netBusy: () => 1, lastChange: () => 0 }, c, { originMs: 0 });
  assert.ok(r.ms >= 100 && r.ms < 150, `${r.ms}`);
  const c2 = simClock();
  c2.t = 5000;
  const late = await waitReady({ loading: () => false, netBusy: () => 1, lastChange: () => 0 }, c2, { originMs: 0 });
  assert.equal(late.ms, 0, "a cap already passed returns at once");
});

test("a busy long-poll page (a request open for minutes) ends within the cap, and a long-poll older than NET_AGE_MS is not waited for", async () => {
  const c = simClock();
  const net = createNetTracker(c.now);
  net.start(1); // a long-poll that never ends
  const r = await waitReady({ loading: () => false, netBusy: () => net.busy(), lastChange: () => 0 }, c);
  assert.ok(r.ms <= ACT_CAP_MS + POLL_MS, `ended within the cap: ${r.ms} ms`);
  // An act that starts when the long-poll is already older than NET_AGE_MS: it does not hold the wait at all.
  c.t += NET_AGE_MS;
  const t0 = c.t;
  const r2 = await waitReady({ loading: () => false, netBusy: () => net.busy(), lastChange: () => 0 }, c);
  assert.equal(r2.why, "quiet");
  assert.equal(c.t, t0, "no wait: the old request is ignored");
});

test("net tracker: young requests count, ended ones and old ones do not, the table is bounded", () => {
  let t = 0;
  const n = createNetTracker(() => t, 1500);
  n.start(1); n.start(2);
  assert.equal(n.busy(), 2);
  n.end(1);
  assert.equal(n.busy(), 1);
  t = 1500;
  assert.equal(n.busy(), 0, "older than 1.5 s: a long-poll or a beacon");
  for (let i = 0; i < 2000; i++) n.start(i);
  assert.ok(n.busy() <= 500, "bounded");
});
