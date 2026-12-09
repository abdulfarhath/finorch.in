/** #5 WORKFLOWS: the store (create / update / list / archive, schedule math, refusals) on the bench database. */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { sql, uuidv7, withUser, type Tx } from "@orchesh/db";
import { benchDb } from "../../bench/harness/db";
import { appDb } from "../db";
import { setStoreClock, workflowStore } from "./store";

let userId: string;
before(async () => {
  const db = await benchDb();
  userId = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${userId}, ${`s-${userId}@bench.test`}, 'S', true)`);
});
const inTx = <T>(fn: (tx: Tx) => Promise<T>) => withUser(appDb(), userId, fn);
const def = { blocks: [{ kind: "wait", id: "bw1", label: "Wait", minutes: 5, inputs: {}, onFail: "stop" }], startValues: [] };

test("create makes signed version 1; update makes version 2 and recomputes next_due_at in India time", async () => {
  setStoreClock(() => new Date("2026-12-08T00:00:00Z"));
  const c = await inTx((tx) => workflowStore.create(tx, userId, { name: "Daily", definition: def, schedule: "30 9 * * *" } as never));
  assert.equal(c.version, 1);
  let d = (await inTx((tx) => workflowStore.get(tx, c.workflowId)))!;
  assert.equal(d.nextDueAt!.toISOString(), "2026-12-08T04:00:00.000Z", "09:30 IST");
  setStoreClock(() => new Date("2026-12-08T05:00:00Z"));
  assert.equal((await inTx((tx) => workflowStore.update(tx, userId, c.workflowId, { name: "Daily", definition: def, schedule: "0 8 * * 1" } as never))).version, 2);
  d = (await inTx((tx) => workflowStore.get(tx, c.workflowId)))!;
  assert.equal(d.version, 2);
  assert.equal(d.nextDueAt!.toISOString(), "2026-12-14T02:30:00.000Z", "Monday 08:00 IST = Monday 02:30 UTC");
  assert.deepEqual(d.versions.map((v) => [v.version, v.status]), [[2, "approved"], [1, "retired"]]);
  // no schedule: no due time
  await inTx((tx) => workflowStore.update(tx, userId, c.workflowId, { name: "Daily", definition: def, schedule: null } as never));
  assert.equal((await inTx((tx) => workflowStore.get(tx, c.workflowId)))!.nextDueAt, null);
  setStoreClock(null);
});

test("bad saves are refused with a plain sentence; archive hides the workflow and stops its schedule", async () => {
  await assert.rejects(inTx((tx) => workflowStore.create(tx, userId, { name: "", definition: def, schedule: null } as never)), /./);
  await assert.rejects(inTx((tx) => workflowStore.create(tx, userId, { name: "x", definition: def, schedule: "99 9 * * *" } as never)), /minute must be from 0 to 59/);
  await assert.rejects(inTx((tx) => workflowStore.create(tx, userId, { name: "x", definition: { blocks: [], startValues: [] }, schedule: null } as never)), /./);
  const c = await inTx((tx) => workflowStore.create(tx, userId, { name: "Gone", definition: def, schedule: "0 1 * * *" } as never));
  assert.ok((await inTx((tx) => workflowStore.list(tx))).some((w) => w.id === c.workflowId));
  await inTx((tx) => workflowStore.archive(tx, userId, c.workflowId));
  assert.ok(!(await inTx((tx) => workflowStore.list(tx))).some((w) => w.id === c.workflowId));
  assert.equal(await inTx((tx) => workflowStore.get(tx, c.workflowId)), null);
  await assert.rejects(inTx((tx) => workflowStore.start(tx, userId, c.workflowId, { trigger: "manual" })), /not found/i);
});
