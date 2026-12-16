/** M2: afterCommit runs after the commit, never after a rollback, and not at all outside withUser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCommit, afterTxEnd, withUser, type Db, type Tx } from "./client.ts";

const fakeDb = (log: string[], fail = false) =>
  ({
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const tx = { execute: async () => undefined } as unknown as Tx;
      const out = await fn(tx);
      if (fail) { log.push("rollback"); throw new Error("boom"); }
      log.push("commit");
      return out;
    },
  }) as unknown as Db;

test("the hook runs after the commit", async () => {
  const log: string[] = [];
  await withUser(fakeDb(log), "u", async () => { assert.equal(afterCommit(() => { log.push("hook"); }), true); log.push("body"); });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ["body", "commit", "hook"]);
});

test("no hook after a rollback", async () => {
  const log: string[] = [];
  await assert.rejects(withUser(fakeDb(log, true), "u", async () => { afterCommit(() => { log.push("hook"); }); }));
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ["rollback"]);
});

test("outside withUser there is nothing to hang on to: false", () => {
  assert.equal(afterCommit(() => undefined), false);
});

test("LOW-4: after the commit the store is closed: a late afterCommit is refused (the caller falls back)", async () => {
  const log: string[] = [];
  let late: boolean | null = null;
  await withUser(fakeDb(log), "u", async () => {
    // an async continuation (a timer) that outlives the transaction still sees its context
    setTimeout(() => { late = afterCommit(() => { log.push("late hook"); }); }, 10);
  });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(late, false, "closed after the commit");
  assert.deepEqual(log, ["commit"]);
});

test("LOW-4: closed after a rollback too", async () => {
  const log: string[] = [];
  let late: boolean | null = null;
  await assert.rejects(withUser(fakeDb(log, true), "u", async () => { setTimeout(() => { late = afterCommit(() => { log.push("late hook"); }); }, 10); }));
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(late, false, "closed after the rollback");
  assert.deepEqual(log, ["rollback"]);
});

test("LOW-4: a hook set inside a rolled-back savepoint still runs (documented: callers check their own state)", async () => {
  const log: string[] = [];
  const db = {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const tx = { execute: async () => undefined, async transaction(f: (t: Tx) => Promise<unknown>) { try { await f(tx as unknown as Tx); } catch { log.push("savepoint rollback"); } } } as unknown as Tx;
      return fn(tx);
    },
  } as unknown as Db;
  await withUser(db, "u", async (tx) => {
    await tx.transaction(async () => { afterCommit(() => { log.push("hook"); }); throw new Error("inner"); });
  });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(log, ["savepoint rollback", "hook"]);
});

test("P7: afterTxEnd runs after a commit AND after a rollback, with the pool; false outside withUser", async () => {
  for (const fail of [false, true]) {
    const log: string[] = [];
    const db = fakeDb(log, fail);
    let got: unknown = null;
    const body = withUser(db, "u", async () => { assert.equal(afterTxEnd((d) => { got = d; log.push("end"); }), true); });
    if (fail) await assert.rejects(body); else await body;
    await new Promise((r) => setTimeout(r, 5));
    assert.deepEqual(log, [fail ? "rollback" : "commit", "end"]);
    assert.equal(got, db, "the hook gets the pool the transaction ran on");
  }
  assert.equal(afterTxEnd(() => undefined), false);
});
