/**
 * P7 (credits plan): an ai_usage row outlives a rolled-back caller. The row is written in the caller's transaction (the
 * caps of that transaction see it) and, once the transaction ended, again on its own connection, idempotent on its id.
 * A fake pool: each transaction keeps its inserts pending; a commit moves them to the table, a rollback drops them.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Message } from "@anthropic-ai/sdk/resources/messages";
import { withUser, type Db, type Tx } from "@orchesh/db";
import { z } from "zod";
import { call, keepUsage, setModelTransport } from "./call.ts";

afterEach(() => setModelTransport(null));

type Row = { id: string; runId: string | null; inputT: number; sessionId: unknown };

/** A fake pool. `fkFail`: the first insert on a NEW transaction that names a run fails like a missing run (23503). */
function fakePool(o: { fkFail?: boolean } = {}) {
  const table = new Map<string, Row>();
  const log: string[] = [];
  let fkLeft = o.fkFail ? 1 : 0;
  const makeTx = (pending: Row[]) => {
    const tx = {
      query: {
        aiUsage: { findMany: async () => [] },
        aiModels: { findFirst: async () => ({ modelId: "small-x" }) },
        users: { findFirst: async () => ({ settings: { monthlyTokenLimit: 1e12 } }) },
        apiKeys: { findFirst: async () => undefined },
      },
      execute: async () => undefined,
      insert: () => ({
        values: (v: Row) => ({
          then(res: (x: unknown) => void, rej: (e: unknown) => void) { pending.push(v); log.push(`insert ${v.id}`); res(undefined); void rej; },
          onConflictDoNothing: async () => {
            if (fkLeft > 0 && v.runId) { fkLeft--; log.push("fk error"); throw Object.assign(new Error("insert or update violates foreign key"), { code: "23503" }); }
            log.push(`upsert ${v.id} run=${v.runId}`);
            if (!table.has(v.id) && !pending.some((p) => p.id === v.id)) pending.push(v);
          },
        }),
      }),
      async transaction<T>(fn: (sp: Tx) => Promise<T>): Promise<T> {
        const inner: Row[] = [];
        try {
          const out = await fn(makeTx(inner) as unknown as Tx);
          pending.push(...inner);
          return out;
        } catch (e) {
          log.push("savepoint rollback");
          throw e;
        }
      },
    };
    return tx;
  };
  const db = {
    async transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
      const pending: Row[] = [];
      try {
        const out = await fn(makeTx(pending) as unknown as Tx);
        for (const r of pending) table.set(r.id, r);
        log.push("commit");
        return out;
      } catch (e) {
        log.push("rollback");
        throw e;
      }
    },
  } as unknown as Db;
  return { db, table, log };
}

const reply = (): Message => ({
  id: "m", type: "message", role: "assistant", model: "x", stop_reason: "tool_use", stop_sequence: null,
  content: [{ type: "tool_use", id: "t", name: "effect_check", input: { happened: "yes", reason: "ok" } }],
  usage: { input_tokens: 7, output_tokens: 3 },
} as unknown as Message);
const schema = z.object({ happened: z.enum(["yes", "no", "unsure"]), reason: z.string() });
const req = { purpose: "explore" as const, prompt: "check" as const, vars: { intent: "i", done: "d", snapshot: "s" }, schema };
const settle = () => new Promise((r) => setTimeout(r, 20));

test("P7: a step that rolls back after its AI call still counts: the ai_usage row is kept on its own connection", async () => {
  const { db, table, log } = fakePool();
  setModelTransport(async () => reply());
  await assert.rejects(withUser(db, "u", async (tx) => {
    await call(req, { tx, userId: "u", runId: "r" });
    throw new Error("the step failed after the call");
  }));
  await settle();
  assert.equal(table.size, 1, `one row kept (${log.join(", ")})`);
  const [row] = [...table.values()];
  assert.equal(row!.inputT, 7);
  assert.equal(row!.runId, "r");
  assert.deepEqual(log.filter((l) => l === "rollback" || l === "commit"), ["rollback", "commit"], "the step rolled back; the row's own transaction committed");
});

test("P7: a committed step keeps exactly one row (the second write is a no-op on the same id)", async () => {
  const { db, table, log } = fakePool();
  setModelTransport(async () => reply());
  await withUser(db, "u", async (tx) => { await call(req, { tx, userId: "u", runId: "r" }); });
  await settle();
  assert.equal(table.size, 1);
  const ids = log.filter((l) => l.startsWith("insert ") || l.startsWith("upsert ")).map((l) => l.split(" ")[1]);
  assert.equal(new Set(ids).size, 1, "the in-transaction insert and the after-end write use the same id");
});

test("P7: a rolled-back savepoint inside a committed transaction still counts", async () => {
  const { db, table, log } = fakePool();
  setModelTransport(async () => reply());
  await withUser(db, "u", async (tx) => {
    await tx.transaction(async (sp) => {
      await call(req, { tx: sp, userId: "u", runId: "r" });
      throw new Error("inner");
    }).catch(() => null);
  });
  await settle();
  assert.ok(log.includes("savepoint rollback"));
  assert.equal(table.size, 1, "kept after the outer commit");
});

test("P7: a run created in the rolled-back transaction: the row is kept without its run (the tokens were still spent)", async () => {
  const { db, table } = fakePool({ fkFail: true });
  const out = await keepUsage(db, { id: "0190a000-0000-7000-8000-00000000000a", userId: "u", runId: "gone", purpose: "explore", model: "m", provider: "anthropic", inputT: 5, outputT: 1, cacheReadT: 0, cacheWriteT: 0, ms: 1 }, null);
  assert.equal(out, "kept_without_run");
  assert.equal([...table.values()][0]!.runId, null);
});

test("P7: a failed API request (no answer) is counted too, also after a rollback", async () => {
  const { db, table } = fakePool();
  setModelTransport(async () => { throw Object.assign(new Error("bad request"), { status: 400 }); });
  await assert.rejects(withUser(db, "u", (tx) => call(req, { tx, userId: "u", runId: "r" })));
  await settle();
  assert.equal(table.size, 1, "the 0-token row of the failed request is kept");
});
