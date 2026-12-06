/**
 * Review fix 1 (blocker): `chat_task_state.run_id` referenced `runs` with no ON DELETE, so deleting a session (user
 * delete, retention job) hit a foreign key error once a chat had a task. 0013 makes it ON DELETE SET NULL with an
 * index, the drizzle schema says the same, and deleteSessionCascade nulls the link itself before it deletes the runs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { deleteSessionCascade } from "./work-sessions.ts";
import type { Tx } from "./client.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const USER = "0190a000-0000-7000-8000-000000000031";
const SESSION = "0190a000-0000-7000-8000-000000000032";
const RUN = "0190a000-0000-7000-8000-000000000033";

test("0013: chat_task_state.run_id is ON DELETE SET NULL and indexed; journal lists it after 0011", () => {
  const sql = mig("0013_task_state_run_fk.sql");
  assert.match(sql, /DROP CONSTRAINT IF EXISTS "chat_task_state_run_id_fkey"/);
  assert.match(sql, /FOREIGN KEY \("run_id"\) REFERENCES "runs"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /CREATE INDEX IF NOT EXISTS "chat_task_state_run_id_idx" ON "chat_task_state" USING btree \("run_id"\)/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = journal.entries.find((x) => x.tag === "0013_task_state_run_fk");
  const prev = journal.entries.find((x) => x.tag === "0011_chat_task_state");
  assert.ok(e && prev, "journal entries");
  assert.equal(e.idx, 13);
  assert.ok(e.when > prev.when, "applied after 0011");
});

test("schema: the run link is ON DELETE SET NULL with an index", () => {
  const cfg = getTableConfig(schema.chatTaskState);
  const fk = cfg.foreignKeys.find((f) => f.reference().columns[0]?.name === "run_id");
  assert.equal(fk?.onDelete, "set null");
  assert.ok(cfg.indexes.some((i) => i.config.name === "chat_task_state_run_id_idx"));
  assert.equal(getTableColumns(schema.chatTaskState).runId.notNull, false);
});

test("deleteSessionCascade nulls chat_task_state.run_id before it deletes the runs", async () => {
  const seen: string[] = [];
  const sessionCols = Object.values(getTableColumns(schema.workSessions)).map((c) => c.name);
  const db = drizzle(async (sql) => {
    const q = sql.toLowerCase();
    seen.push(q);
    if (q.startsWith(`select`) && q.includes(`from "work_sessions"`)) {
      const r: Record<string, unknown> = { id: SESSION, user_id: USER, title: "default", bind_salt: "s", delete_after: new Date().toISOString() };
      return { rows: [sessionCols.map((n) => r[n] ?? null)] };
    }
    if (q.startsWith(`select`) && q.includes(`from "runs"`) && q.includes("not in")) return { rows: [] };
    if (q.startsWith(`select`) && q.includes(`from "runs"`)) return { rows: [[RUN]] };
    return { rows: [] };
  }, { schema });
  await deleteSessionCascade(db as unknown as Tx, { id: USER }, SESSION);
  const nulled = seen.findIndex((q) => /^update "chat_task_state" set .*"run_id" = \$\d+ where "chat_task_state"."run_id" in/.test(q));
  const runsGone = seen.findIndex((q) => q.startsWith(`delete from "runs"`));
  assert.ok(nulled >= 0, "chat_task_state link nulled");
  assert.ok(runsGone > nulled, "before the runs are deleted");
});
