// M12 J6: abort_step cuts the act in flight at its next wait.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepAbort } from "./abort.ts";

test("a pending wait ends at once on abort, with 'aborted'", async () => {
  const a = stepAbort();
  const t0 = Date.now();
  const p = a.wait(5_000);
  a.abort();
  assert.equal(await p, "aborted");
  assert.ok(Date.now() - t0 < 1_000);
  assert.equal(a.aborted, true);
});

test("after abort every next wait (a retry way) is skipped until reset", async () => {
  const a = stepAbort();
  a.abort();
  assert.equal(await a.wait(5_000), "aborted");
  a.reset();
  assert.equal(a.aborted, false);
  assert.equal(await a.wait(1), "time");
});

test("a wait that ran its time is 'time'; an abort after it changes nothing that ended", async () => {
  const a = stepAbort();
  assert.equal(await a.wait(1), "time");
  a.abort();
  assert.equal(a.aborted, true);
});
