import assert from "node:assert/strict";
import { test } from "node:test";
import { startCheck, takeVerdict, type PendingCheck } from "./step-check";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

test("lean tab: starting a check does not wait for it; taking it waits, once", async () => {
  const slot: { pendingCheck?: PendingCheck } = {};
  const t0 = Date.now();
  let done = false;
  slot.pendingCheck = startCheck(async () => { await sleep(80); done = true; return { stepId: "s1", no: true, reason: "x" }; });
  assert.ok(Date.now() - t0 < 40 && !done, "startCheck returned at once, the check still runs");
  await sleep(10); // the caller does other work (the next explorer call) meanwhile
  assert.deepEqual(await takeVerdict(slot), { stepId: "s1", no: true, reason: "x" });
  assert.ok(done, "taking the verdict waited for the check");
  assert.equal(await takeVerdict(slot), undefined, "a verdict is taken once");
});

test("lean tab: a check that throws is no verdict (the run is not stopped by it)", async () => {
  const seen: unknown[] = [];
  const slot: { pendingCheck?: PendingCheck } = { pendingCheck: startCheck(async () => { throw new Error("outage"); }, (e) => seen.push(e)) };
  assert.equal(await takeVerdict(slot), undefined);
  assert.equal(seen.length, 1);
  const sync: { pendingCheck?: PendingCheck } = { pendingCheck: startCheck(() => { throw new Error("sync"); }) };
  assert.equal(await takeVerdict(sync), undefined);
});
