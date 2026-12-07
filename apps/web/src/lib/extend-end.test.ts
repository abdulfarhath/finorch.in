/**
 * EXT: two posts of the end card for ONE run (the status listener and the restart catch-up) must not both pass the
 * "posted?" check before either has inserted: postExtendResult takes pg_advisory_xact_lock on the run id first.
 * The bench cannot see this (PGlite is one session: the posts run one after the other). So this test puts the REAL
 * postExtendResult on two independent "connections" at once. The database behind them is a recording fake that models
 * the one Postgres rule the fix relies on: an advisory xact lock on a key is held until that transaction ends, and a
 * second taker of the same key waits. The check point (the first read of the run, where "posted?" is decided) is held
 * open for a while on each connection, so both reach it together unless the lock keeps one of them out.
 * Not a real two-connection Postgres run (none in the gate); the lock's key and its place in the transaction are real.
 */
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "../../../../packages/db/src/schema.ts";

process.env.APP_DATABASE_URL ??= "postgres://fake:fake@localhost:1/fake";
process.env.JOBS_DATABASE_URL ??= "postgres://fake:fake@localhost:1/fake";

const conn = new AsyncLocalStorage<number>();
const locks = new Map<string, { by: number; free: Promise<void>; release: () => void }>();
const held = new Map<number, string[]>();
let inCheck = 0;
let maxInCheck = 0;
const keysTaken: string[] = [];
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const server = async (q: string, params: unknown[]): Promise<{ rows: unknown[] }> => {
  const me = conn.getStore()!;
  if (/pg_advisory_xact_lock/.test(q)) {
    const key = String(params[0]);
    keysTaken.push(key);
    for (let cur = locks.get(key); cur && cur.by !== me; cur = locks.get(key)) await cur.free;
    let release!: () => void;
    locks.set(key, { by: me, free: new Promise<void>((r) => (release = r)), release });
    held.set(me, [...(held.get(me) ?? []), key]);
    return { rows: [] };
  }
  if (/from "runs"/.test(q)) { // the check point: "is the card posted?" is decided from here on
    inCheck++;
    maxInCheck = Math.max(maxInCheck, inCheck);
    await wait(150);
    inCheck--;
    return { rows: [] };
  }
  if (/^(commit|rollback)/i.test(q)) {
    for (const k of held.get(me) ?? []) { const l = locks.get(k); locks.delete(k); l?.release(); }
    held.delete(me);
  }
  return { rows: [] };
};
const proxy = drizzle(async (q, params) => server(q, params), { schema });
// drizzle's proxy driver has no transactions: begin / commit are sent by hand, so each one stays on its own connection.
const fake = Object.assign(Object.create(proxy), {
  transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
    await server("begin", []);
    try {
      const r = await fn(proxy);
      await server("commit", []);
      return r;
    } catch (e) {
      await server("rollback", []);
      throw e;
    }
  },
});
(globalThis as unknown as { orcheshPools: unknown }).orcheshPools = { APP_DATABASE_URL: fake, JOBS_DATABASE_URL: fake };

const USER = "0190a000-0000-7000-8000-000000000001";
const RUN = "0190a000-0000-7000-8000-000000000002";

test("two posts for one run never check 'posted?' at the same time (advisory lock on the run id)", async () => {
  const { postExtendResult } = await import("./extend-end.ts");
  await Promise.all([1, 2].map((c) => conn.run(c, () => postExtendResult(USER, RUN))));
  assert.equal(keysTaken.length, 2, "each post takes the lock");
  assert.ok(keysTaken.every((k) => k.includes(RUN)), "the lock key names the run");
  assert.equal(maxInCheck, 1, "the second post waited for the first");
});
