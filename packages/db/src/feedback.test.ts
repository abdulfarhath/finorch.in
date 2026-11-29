/**
 * loop 8.5: thumbs up/down on the `result` card. The payload is ids and fixed codes only (no free text), and a
 * row one user wrote is not readable by another (RLS).
 * No database in the gate: the RLS proof reads the migrations. 0010 creates `run_feedback` with a NOT NULL
 * `user_id` and ends with `orchesh_secure_tables()`, which (0001) gives every table with `user_id` the
 * `owner_only` policy `user_id = app_user_id()`, ENABLE + FORCE. A pg-proxy fake then checks the store sets
 * `app.user_id` (through `withUser`) before it reads or writes, so the policy has a user to filter on.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { ENUMS, zRunFeedback } from "@orchesh/shared";
import * as schema from "./schema.ts";
import { listRunFeedback, saveRunFeedback } from "./feedback.ts";
import { withUser, type Db } from "./client.ts";

const RUN = "0190a000-0000-7000-8000-000000000011";
const A = "0190a000-0000-7000-8000-000000000012";
const B = "0190a000-0000-7000-8000-000000000013";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("payload schema has no free text: ids and fixed codes only, extra keys refused", () => {
  type Def = { type: string; format?: string; innerType?: { _zod: { def: Def } } };
  for (const [k, v] of Object.entries(zRunFeedback.shape)) {
    let d = (v as unknown as { _zod: { def: Def } })._zod.def;
    if (d.type === "optional") d = d.innerType!._zod.def;
    assert.ok(d.type === "enum" || (d.type === "string" && d.format === "uuid"), `${k} is an id or a code`);
  }
  assert.ok(zRunFeedback.safeParse({ runId: RUN, vote: "down", reason: "wrong_step" }).success);
  assert.ok(zRunFeedback.safeParse({ runId: RUN, vote: "up" }).success);
  assert.ok(!zRunFeedback.safeParse({ runId: RUN, vote: "down", reason: "it typed my PAN wrong" }).success);
  assert.ok(!zRunFeedback.safeParse({ runId: RUN, vote: "down", reason: "other", note: "free text" }).success);
  assert.ok(!zRunFeedback.safeParse({ runId: RUN, vote: "up", reason: "too_slow" }).success, "a reason only goes with down");
  for (const c of Object.values(getTableColumns(schema.runFeedback))) {
    assert.ok(["PgUUID", "PgTimestamp", "PgEnumColumn"].includes(c.columnType), `column ${c.name} holds no free text`);
  }
  assert.deepEqual([...ENUMS.feedbackVote], ["up", "down"]);
});

test("RLS: run_feedback is owned (user_id NOT NULL) and secured with the owner-only policy", () => {
  const sql = mig("0010_run_feedback.sql");
  assert.match(sql, /CREATE TABLE "run_feedback"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const rls = mig("0001_rls.sql");
  assert.match(rls, /ENABLE ROW LEVEL SECURITY/);
  assert.match(rls, /FORCE ROW LEVEL SECURITY/);
  assert.match(rls, /CREATE POLICY owner_only ON %I USING \(user_id = app_user_id\(\)\) WITH CHECK \(user_id = app_user_id\(\)\)/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { tag: string }[] };
  assert.ok(journal.entries.some((e) => e.tag === "0010_run_feedback"));
});

// shortcut: RLS is proved from the migration text and a fake that applies owner_only, not on a real Postgres — upgrade: run this test against a throwaway migrated database as the app role
/** A fake Postgres that applies the owner_only rule to `run_feedback` with the `app.user_id` of the transaction. */
function fakeDb() {
  const rows: Record<string, unknown>[] = [];
  let me: string | null = null;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) { me = null; return { rows: [] }; }
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    if (q.startsWith(`insert into "run_feedback"`)) {
      // `insert into "t" ("a", "b") values ($1, default) on conflict ...`: map each column to its parameter.
      const names = [...q.match(/^insert into "run_feedback" \(([^)]*)\)/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const slots = q.match(/values \(([^)]*)\)/)![1]!.split(",").map((s) => s.trim());
      const r = Object.fromEntries(names.map((n, i) => {
        const m = /^\$(\d+)$/.exec(slots[i]!);
        return [n, m ? params[Number(m[1]) - 1] : null];
      }));
      if (r.user_id !== me) throw new Error("new row violates row-level security policy");
      const old = rows.findIndex((x) => x.user_id === r.user_id && x.run_id === r.run_id);
      if (old >= 0) rows[old] = { ...rows[old], vote: r.vote, reason: r.reason };
      else rows.push(r);
      return { rows: [] };
    }
    if (q.includes(`from "run_feedback"`)) {
      // owner_only: USING (user_id = app_user_id()); the query itself filters on run_id only.
      return { rows: rows.filter((r) => r.user_id === me && r.run_id === params[0]).map((r) => [r.vote, r.reason ?? null]) };
    }
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  // pg-proxy has no transactions; withUser only needs `transaction`. A new transaction starts with no user.
  return { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db;
}

test("insert as one user is not readable as another", async () => {
  const db = fakeDb();
  const save = (user: string, f: unknown) => withUser(db, user, (tx) => saveRunFeedback(tx, user, f));
  const list = (user: string) => withUser(db, user, (tx) => listRunFeedback(tx, RUN));
  await save(A, { runId: RUN, vote: "down", reason: "wrong_step" });
  const mine = await list(A);
  assert.equal(mine.length, 1);
  assert.equal(mine[0]!.reason, "wrong_step");
  assert.deepEqual(await list(B), []);
  await assert.rejects(save(B, { runId: RUN, vote: "down", reason: "it typed my PAN wrong" }));
  await save(A, { runId: RUN, vote: "up" });
  const again = await list(A);
  assert.equal(again.length, 1, "one vote per user and run");
  assert.equal(again[0]!.vote, "up");
  assert.equal(again[0]!.reason, null);
});
