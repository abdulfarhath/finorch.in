/**
 * loop 9.9: the History page of one subagent reads only that subagent's runs, files and usage.
 * No database: a pg-proxy fake records every query and returns no rows. Each query that reads runs (the list),
 * evidence or ai_usage must filter on `skills.subagent_id` with the asked id; a loader that forgot the filter
 * would show another subagent's rows and fails here. Session uploads (not tied to one subagent) are not read.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { withUser, type Db } from "@orchesh/db";
import { loadSubagentHistory } from "./subagent-history";

const USER = "0190a000-0000-7000-8000-0000000000a1";
const SUB = "0190a000-0000-7000-8000-000000000011";

function fakeDb(seen: { sql: string; params: unknown[] }[]) {
  const db = drizzle(async (sql, params) => {
    seen.push({ sql: sql.toLowerCase(), params });
    return { rows: [] };
  });
  return { transaction: (fn: (tx: typeof db) => Promise<unknown>) => fn(db) } as unknown as Db;
}

test("loader scoped to the subagent", async () => {
  const seen: { sql: string; params: unknown[] }[] = [];
  const out = await withUser(fakeDb(seen), USER, (tx) => loadSubagentHistory(tx, SUB));
  assert.deepEqual(out.runs, []);
  assert.deepEqual(out.files, []);
  assert.equal(out.usage.total, 0);

  const reads = seen.filter((q) => /from "evidence"|from "ai_usage"|from "runs" inner join "work_sessions"/.test(q.sql));
  assert.equal(reads.length, 3, "runs list, evidence and usage");
  for (const q of reads) {
    const m = /"skills"\."subagent_id" = \$(\d+)/.exec(q.sql);
    assert.ok(m, `no subagent filter in: ${q.sql}`);
    assert.equal(q.params[Number(m[1]) - 1], SUB);
  }
  assert.ok(!seen.some((q) => q.sql.includes(`from "session_files"`)), "uploads are not per subagent");
});
