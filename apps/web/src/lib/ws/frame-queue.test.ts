// D-rev20 (review 6): the gateway handles one run's frames in arrival order. A `gate` frame handled at once must never
// overtake the first snapshot, whose tab pin is written first (an async DB call).
import { test } from "node:test";
import assert from "node:assert/strict";
import { frameQueue } from "./frame-queue.ts";

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("review 6: an async first frame (snapshot + pin write) is handled before a sync frame that came after it", async () => {
  const q = frameQueue();
  const seen: string[] = [];
  q(async () => { await tick(20); seen.push("snapshot"); });
  q(() => { seen.push("gate"); });
  await q(() => { seen.push("continue"); });
  assert.deepEqual(seen, ["snapshot", "gate", "continue"]);
});

test("review 6: a frame that throws does not stop the frames behind it", async () => {
  const q = frameQueue();
  const seen: string[] = [];
  const errors: unknown[] = [];
  const q2 = frameQueue((e) => errors.push(e));
  q2(async () => { throw new Error("db down"); });
  await q2(() => { seen.push("next"); });
  assert.deepEqual(seen, ["next"]);
  assert.equal(errors.length, 1);
  await q(() => undefined);
});

test("review 6: two runs have two queues (one slow run never holds another)", async () => {
  const a = frameQueue(), b = frameQueue();
  const seen: string[] = [];
  a(async () => { await tick(20); seen.push("a"); });
  await b(() => { seen.push("b"); });
  assert.deepEqual(seen, ["b"]);
});
