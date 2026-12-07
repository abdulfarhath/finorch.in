// B3: the worker's wait for the run tab, on fakes (events and timers by hand).
import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV_GRACE_MS, RECHECK_MS, waitTabReady } from "./tab-ready.ts";

function rig(initial: string) {
  let status = initial;
  let cb: ((s: string | undefined) => void) | undefined;
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const deps = {
    get: async () => ({ status }),
    listen: (f: (s: string | undefined) => void) => { cb = f; return () => { cb = undefined; }; },
    timer: (fn: () => void, ms: number) => { const t = { fn, ms, live: true }; timers.push(t); return () => { t.live = false; }; },
  };
  const fire = (ms: number) => timers.filter((t) => t.live && t.ms === ms).forEach((t) => { t.live = false; t.fn(); });
  return { deps, timers, fire, set: (s: string) => { status = s; cb?.(s); } };
}
const tick = () => new Promise<void>((r) => setImmediate(r));

test("a complete tab is ready after the short navigation grace, not a 300 ms sleep", async () => {
  const r = rig("complete");
  let out: unknown;
  void waitTabReady(r.deps).then((t) => (out = t));
  await tick();
  assert.equal(out, undefined, "waits the grace");
  assert.ok(r.timers.some((t) => t.live && t.ms === NAV_GRACE_MS && NAV_GRACE_MS <= 100));
  r.fire(NAV_GRACE_MS);
  await tick();
  assert.deepEqual(out, { status: "complete" });
});

test("a loading tab is ready on its complete event", async () => {
  const r = rig("loading");
  let out: unknown;
  void waitTabReady(r.deps).then((t) => (out = t));
  await tick();
  assert.equal(out, undefined);
  r.set("complete");
  await tick();
  assert.deepEqual(out, { status: "complete" });
});

test("a navigation that starts inside the grace is waited for", async () => {
  const r = rig("complete");
  let out: unknown;
  void waitTabReady(r.deps).then((t) => (out = t));
  await tick();
  r.set("loading");
  r.fire(NAV_GRACE_MS); // the grace timer was cancelled: nothing happens
  await tick();
  assert.equal(out, undefined, "still loading");
  r.set("complete");
  await tick();
  assert.deepEqual(out, { status: "complete" });
});

test("a tab that never completes is given up on at the max", async () => {
  const r = rig("loading");
  let out: unknown;
  void waitTabReady(r.deps, { maxMs: 777 }).then((t) => (out = t));
  await tick();
  r.fire(777);
  await tick();
  assert.deepEqual(out, { status: "loading" });
});

test("a complete event that fired before get() answered 'loading' does not stall to the 15 s cap: the re-check finishes it", async () => {
  const r = rig("loading");
  let out: unknown;
  let release: (() => void) | undefined;
  let first = true;
  const deps = { ...r.deps, get: () => (first ? ((first = false), new Promise<{ status: string }>((res) => { release = () => res({ status: "loading" }); })) : r.deps.get()) };
  void waitTabReady(deps).then((t) => (out = t));
  r.set("complete"); // the event arrives while the first get() is still pending (loading flag not set yet: ignored)
  release!(); // the stale answer
  await tick();
  assert.equal(out, undefined);
  r.fire(RECHECK_MS);
  await tick();
  assert.deepEqual(out, { status: "complete" });
});

test("a tab closed while loading ends the wait at the re-check, not at 15 s", async () => {
  let gone = false;
  const r = rig("loading");
  const deps = { ...r.deps, get: async () => (gone ? null : { status: "loading" }) };
  let out: unknown = "pending";
  void waitTabReady(deps).then((t) => (out = t));
  await tick();
  gone = true;
  r.fire(RECHECK_MS);
  await tick();
  assert.equal(out, null);
});
