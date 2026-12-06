/**
 * M12 J7 + J9 (0014): a chat parks ONE run (paused) while a side task runs in the same work session; the brain's
 * rolling summary is kept with the chat state. No database: the migration text and pg-proxy fakes (like 0013's test).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { createRun } from "./runs.ts";
import { chatOfRun, putBrainSummary, setParkedRun } from "./task-state.ts";
import type { Tx } from "./client.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const CHAT = "0190a000-0000-7000-8000-000000000041";
const RUN = "0190a000-0000-7000-8000-000000000042";
const SESSION = "0190a000-0000-7000-8000-000000000043";
const USER = "0190a000-0000-7000-8000-000000000044";

test("0014: parked_run_id (FK, ON DELETE SET NULL), brain_summary + turns; the active index skips paused; journal 14", () => {
  const sql = mig("0014_side_task_memory.sql");
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "parked_run_id" uuid/);
  assert.match(sql, /FOREIGN KEY \("parked_run_id"\) REFERENCES "runs"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS "brain_summary" text/);
  assert.match(sql, /"brain_summary_turns" integer DEFAULT 0 NOT NULL/);
  assert.match(sql, /DROP INDEX IF EXISTS "runs_one_active_per_session"/);
  assert.match(sql, /CREATE UNIQUE INDEX "runs_one_active_per_session" ON "runs" \("session_id"\) WHERE "status" NOT IN \('done', 'failed', 'stopped', 'paused'\)/);
  assert.doesNotMatch(sql, /DISABLE ROW LEVEL SECURITY|DROP POLICY/, "RLS of chat_task_state is untouched (owner_only, 0011)");
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = journal.entries.find((x) => x.tag === "0014_side_task_memory");
  const prev = journal.entries.find((x) => x.tag === "0013_task_state_run_fk");
  assert.ok(e && prev);
  assert.equal(e.idx, 14);
  assert.ok(e.when > prev.when);
});

test("schema mirrors 0014: the columns, the FK and the index predicate", () => {
  const cols = getTableColumns(schema.chatTaskState);
  assert.equal(cols.parkedRunId.notNull, false);
  assert.equal(cols.brainSummary.notNull, false);
  assert.equal(cols.brainSummaryTurns.notNull, true);
  const fk = getTableConfig(schema.chatTaskState).foreignKeys.find((f) => f.reference().columns[0]?.name === "parked_run_id");
  assert.equal(fk?.onDelete, "set null");
  // CORE2-5 (0020) replaced 0014's per-session index with the per-chat one; it keeps 0014's rule: a paused run does not
  // hold the slot, so a parked run and its side task share the chat.
  const idx = getTableConfig(schema.runs).indexes.find((i) => i.config.name === "runs_one_active_per_chat");
  assert.ok(idx?.config.unique);
});

/** pg-proxy fake: records SQL; answers selects with no rows (or the given rows). */
function fakeDb(answer: (q: string) => unknown[][] = () => []) {
  const seen: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    seen.push({ sql: q, params });
    return { rows: answer(q) };
  }, { schema });
  return { seen, tx: db as unknown as Tx };
}

test("createRun: a paused run that a chat parked does not count as the chat's open run", async () => {
  const { seen, tx } = fakeDb((q) => (q.includes(`from "chats"`) ? [[CHAT]] : q.startsWith(`insert into "runs"`) ? [Object.keys(getTableColumns(schema.runs)).map(() => null)] : []));
  await createRun(tx, { userId: USER, sessionId: SESSION, chatId: CHAT, mode: "training", goal: "check my email" });
  const check = seen.find((s) => s.sql.startsWith(`select "id", "status", "started_at" from "runs"`));
  assert.ok(check);
  // CORE2-5: paused (parked side task or user pause) is one of the statuses that do not hold the chat's slot.
  assert.match(check.sql, /"runs"\."chat_id" = \$1 and "runs"\."status" not in/);
  assert.ok(check.params.includes("paused"));
});

test("setParkedRun / putBrainSummary write the chat's row; chatOfRun finds a parked run's chat too", async () => {
  const { seen, tx } = fakeDb();
  await setParkedRun(tx, CHAT, RUN);
  await putBrainSummary(tx, CHAT, "The user filed GST.", 8);
  await chatOfRun(tx, RUN);
  assert.ok(seen.some((s) => s.sql.startsWith(`update "chat_task_state"`) && s.sql.includes(`"parked_run_id" = $1`) && s.params.includes(RUN) && s.params.includes(CHAT)));
  assert.ok(seen.some((s) => s.sql.includes(`"brain_summary" =`) && s.params.includes(8)));
  const q = seen.find((s) => s.sql.includes(`select "chat_id" from "chat_task_state"`));
  assert.match(q!.sql, /\("chat_task_state"\."run_id" = \$1 or "chat_task_state"\."parked_run_id" = \$2\)/);
});
