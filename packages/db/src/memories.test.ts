/**
 * M5 D3 / D5: `memories` (taught rules) and `runs.outcome`. No database in the gate: the RLS proof reads the migration
 * (like task-state.test.ts), and a pg-proxy fake checks the store writes as the caller (withUser) and drops the oldest
 * rows past the scope's cap.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { ENUMS } from "@orchesh/shared";
import * as schema from "./schema.ts";
import { withUser, type Db } from "./client.ts";
import { MEMORY_CAPS, rulesFor, saveMemory } from "./memories.ts";

const A = "0190a000-0000-7000-8000-000000000031";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("D3 schema: memories has scope / scope_key / text / status / source; runs has outcome", () => {
  const cols = getTableColumns(schema.memories);
  for (const k of ["userId", "scope", "scopeKey", "text", "status", "source", "createdAt", "updatedAt"]) assert.ok(k in cols, `${k} column`);
  assert.equal(cols.scopeKey.notNull, false);
  assert.equal(cols.text.notNull, true);
  assert.deepEqual([...ENUMS.memoryScope], ["me", "site", "subagent"]);
  assert.deepEqual([...ENUMS.memoryStatus], ["proposed", "approved"]);
  assert.deepEqual([...ENUMS.memorySource], ["command", "correction"]);
  assert.equal(getTableColumns(schema.runs).outcome.notNull, false);
});

test("D3 RLS: 0012 creates memories owned (user_id NOT NULL), caps text at 300 and outcome at 200, secures tables; journal valid", () => {
  const sql = mig("0012_memory.sql");
  assert.match(sql, /CREATE TABLE "memories"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /CHECK \(char_length\("text"\) <= 300\)/);
  assert.match(sql, /ALTER TABLE "runs" ADD COLUMN "outcome" text/);
  assert.match(sql, /CHECK \(char_length\("outcome"\) <= 200\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  journal.entries.forEach((e, i) => assert.equal(e.idx, i, `journal idx ${i}`));
  // 0012 is followed by later migrations (0013 task-state FK): find it by tag; `when` must rise through the journal.
  const i = journal.entries.findIndex((x) => x.tag === "0012_memory");
  assert.ok(i > 0, "0012_memory is in the journal");
  journal.entries.slice(1).forEach((x, k) => assert.ok(x.when > journal.entries[k]!.when, `journal when rises at ${x.tag}`));
});

/** A fake Postgres: records the SQL and the user of the tx; `select ... from "memories"` returns `rows`. */
function fakeDb(rows: () => unknown[][]) {
  const seen: { sql: string; params: unknown[]; me: string | null }[] = [];
  let me: string | null = null;
  let selects = 0;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    seen.push({ sql: q, params, me });
    if (q.startsWith("insert into \"memories\"")) return { rows: [["new-id"]] };
    if (q.startsWith("select") && q.includes("from \"memories\"")) return { rows: selects++ === 0 ? [] : rows() };
    return { rows: [] };
  }, { schema });
  return { seen, db: { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db };
}

test("D3 store: saveMemory inserts as the caller and drops the oldest rows past the site cap (20)", async () => {
  const ids = Array.from({ length: MEMORY_CAPS.site + 2 }, (_, i) => [`m${i}`]); // newest first
  const { seen, db } = fakeDb(() => ids);
  const out = await withUser(db, A, (tx) => saveMemory(tx, {
    userId: A, scope: "site", scopeKey: "web.whatsapp.com", text: "  Always press   Escape ", status: "approved", source: "command",
  }));
  assert.equal(out.id, "new-id");
  assert.deepEqual(out.dropped, ["m20", "m21"]);
  const ins = seen.find((s) => s.sql.startsWith(`insert into "memories"`));
  assert.ok(ins);
  assert.equal(ins.me, A, "app.user_id set before the write (RLS)");
  assert.ok(ins.params.includes("Always press Escape"), "text tidied");
  const del = seen.find((s) => s.sql.startsWith(`delete from "memories"`));
  assert.ok(del && del.params.includes("m20") && del.params.includes("m21"));
});

test("D3 store: a me rule has no scope key; a site rule needs one", async () => {
  const { seen, db } = fakeDb(() => []);
  await withUser(db, A, (tx) => saveMemory(tx, { userId: A, scope: "me", scopeKey: "ignored", text: "Never click Archive", status: "approved", source: "command" }));
  const ins = seen.find((s) => s.sql.startsWith(`insert into "memories"`))!;
  assert.ok(!ins.params.includes("ignored"));
  await assert.rejects(withUser(db, A, (tx) => saveMemory(tx, { userId: A, scope: "site", scopeKey: null, text: "x y z w", status: "approved", source: "command" })));
});

test("D3 store: rulesFor reads approved rules of me + the site", async () => {
  const { seen, db } = fakeDb(() => []);
  await withUser(db, A, (tx) => rulesFor(tx, { site: "web.whatsapp.com" }));
  const q = seen.find((s) => s.sql.includes(`from "memories"`))!;
  assert.ok(q.params.includes("approved") && q.params.includes("web.whatsapp.com") && q.params.includes("me"));
});
