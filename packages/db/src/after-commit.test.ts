/** M2: afterCommit runs after the commit, never after a rollback, and not at all outside withUser. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { afterCommit, withUser, type Db, type Tx } from "./client.ts";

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
