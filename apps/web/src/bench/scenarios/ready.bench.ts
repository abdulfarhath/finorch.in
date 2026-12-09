/**
 * CORE3 lane B3: readiness waits. The fixed sleeps (300 ms + 400 ms quiet + 400/600 ms click look + a 2-8 s load
 * back-off) are replaced by real readiness (page not loading, DOM quiet, tab complete). Rows: a fast page settles in
 * under 300 ms of simulated time; a slow page (late content) is still waited for; an act's result carries its ms and
 * the snapshot follows it with no extra snapshot request from the server.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { NAV_CAP_MS, QUIET_CAP_MS, QUIET_MS, waitReady, type ReadyClock } from "../../../../extension/src/page/ready";
import { NAV_GRACE_MS, waitTabReady } from "../../../../extension/src/tab-ready";
import { approveSend, lastRun, waOrder } from "../harness/flows";
import { clampMs, zClientFrame } from "@orchesh/shared";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

/** Simulated time: the clock moves only when the wait sleeps, so the numbers are exact and nothing really waits. */
const sim = (): ReadyClock & { t: number } => {
  const c = { t: 0, now: () => c.t, sleep: async (ms: number) => { c.t += ms; } };
  return c;
};

/** A page that draws its content at `at` ms, loads until `loadsUntil` ms. */
const page = (c: { t: number }, o: { loadsUntil?: number; mutations: number[] }) => ({
  loading: () => c.t < (o.loadsUntil ?? 0),
  lastChange: () => o.mutations.filter((m) => m <= c.t).at(-1) ?? 0,
});

test("ready:fast-page-settles-under-300ms-simulated", async () => {
  const c = sim();
  const r = await waitReady(page(c, { mutations: [10, 40] }), c);
  assert.equal(r.why, "quiet");
  assert.ok(r.ms < 300, `a fast page settled in ${r.ms} ms (the old fixed waits were 300 + 400 ms)`);
  const tab = await waitTabReady({ get: async () => ({ status: "complete" }), listen: () => () => undefined, timer: (fn, ms) => { if (ms <= 100) fn(); return () => undefined; } }); // only the short grace fires: the 15 s cap never does
  assert.equal(tab?.status, "complete");
  assert.ok(NAV_GRACE_MS < 100);
});

test("ready:slow-page-with-late-content-still-waits-until-ready", async () => {
  const c = sim();
  // The production ReadyPage shape (page/settle.ts): `loading` = document.readyState, `lastChange` = the observer; NO
  // netBusy (the extension has no webRequest permission). A slow document is waited for until it has loaded and drawn.
  const r = await waitReady({ loading: () => c.t < 2400, lastChange: () => (c.t >= 2400 ? 2400 : 0) }, c, { capMs: NAV_CAP_MS }); // C3: a navigation's cap is 3 s
  assert.equal(r.why, "quiet");
  assert.ok(r.ms >= 2400 + QUIET_MS, `waited for the slow document: ${r.ms} ms`);
  // A page that never settles is still bounded.
  const c2 = sim();
  const never = await waitReady({ loading: () => false, lastChange: () => c2.t }, c2);
  assert.equal(never.why, "quiet_cap");
  assert.ok(never.ms <= QUIET_CAP_MS + 100);
});

test("ready:a-bad-ms-never-drops-the-result-frame", () => {
  const frame = (ms: number) => ({ t: "result", run_id: "r", seq: 1, ok: true, ms });
  for (const ms of [-5, 700_000, 1.5]) {
    const p = zClientFrame.safeParse(frame(ms));
    assert.ok(p.success, `a result with ms ${ms} still parses (the metric is dropped, not the frame)`);
  }
  assert.equal(clampMs(-5), 0);
  assert.equal(clampMs(700_000), 600_000);
  assert.equal(clampMs(12.4), 12);
  assert.equal(clampMs(Number.NaN), 0);
  assert.equal(clampMs(250), 250);
});

scenario("ready:act-result-carries-ms-and-the-snapshot-follows-with-no-extra-request", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  await waOrder(w, WA, { save: true });
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  await approveSend(w);
  await w.idle();
  const out = w.ext.framesOut.filter((f) => f.runId === run.id).map((f) => f.frame);
  const acts = out.map((f, i) => ({ f, i })).filter((x) => x.f.t === "result" && x.f.ok && x.f.check);
  assert.ok(acts.length > 0, "the run acted");
  for (const { f, i } of acts) {
    assert.equal(typeof (f as { ms?: number }).ms, "number", "each act result has its ms (speed metric)");
    assert.equal(out[i + 1]?.t, "snapshot", "the post-act snapshot follows the result at once");
  }
  // Every do the server sent, in order. A WAIT may open the run (first look) or follow a gate; none sits between acts.
  const seq = w.ext.framesIn.filter((f) => f.runId === run.id).map((f) => (f.frame.t === "do" ? (f.frame.act as { op: string }).op : f.frame.t));
  const isAct = (op: string) => ["OPEN", "CLICK", "TYPE", "SELECT"].includes(op);
  const first = seq.findIndex(isAct);
  const last = seq.findLastIndex(isAct);
  assert.ok(first >= 0 && last > first, `the run did several acts: ${seq}`);
  assert.deepEqual(seq.slice(first, last + 1).filter((op) => op === "WAIT"), [], `no extra snapshot request (do WAIT) between acts: ${seq}`);
});
