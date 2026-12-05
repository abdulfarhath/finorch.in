/**
 * M3 D1: `chat_task_state`, the working memory of a chat's task (one row per chat). It holds the order text as the
 * user gave it (PII-checked by the caller), the site, the last run and open / done. RLS like every user table.
 * No database in the gate: the RLS proof reads the migration (same as feedback.test.ts), and a pg-proxy fake checks
 * the store sets `app.user_id` (withUser) and upserts on chat_id.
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
import { chatTaskStateOf, markTaskDone, putTaskState } from "./task-state.ts";

const CHAT = "0190a000-0000-7000-8000-000000000021";
const RUN = "0190a000-0000-7000-8000-000000000022";
const A = "0190a000-0000-7000-8000-000000000023";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("D1 schema: chat_task_state has the working-memory columns, chat_id unique", () => {
  const cols = getTableColumns(schema.chatTaskState);
  for (const k of ["chatId", "userId", "runId", "goal", "site", "tabId", "summary", "status", "updatedAt"]) assert.ok(k in cols, `${k} column`);
  assert.equal(cols.chatId.isUnique, true);
  assert.equal(cols.chatId.notNull, true);
  assert.equal(cols.tabId.notNull, false);
  assert.equal(cols.summary.notNull, false);
  assert.deepEqual([...ENUMS.taskStateStatus], ["open", "done"]);
});

test("D1 RLS: 0011 creates chat_task_state owned (user_id NOT NULL) and secures it with the owner-only policy", () => {
  const sql = mig("0011_chat_task_state.sql");
  assert.match(sql, /CREATE TYPE "task_state_status" AS ENUM \('open', 'done'\)/);
  assert.match(sql, /CREATE TABLE "chat_task_state"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"chat_id" uuid NOT NULL REFERENCES "chats"\("id"\)/);
  assert.match(sql, /CONSTRAINT "chat_task_state_chat_id_unique" UNIQUE \("chat_id"\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  const e = journal.entries.find((x) => x.tag === "0011_chat_task_state");
  assert.ok(e, "journal entry");
  assert.equal(e.idx, 11);
});

/** A fake Postgres that records the SQL and the user of the transaction. */
function fakeDb() {
  const seen: { sql: string; params: unknown[]; me: string | null }[] = [];
  let me: string | null = null;
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    seen.push({ sql: q, params, me });
    return { rows: [] };
  }, { schema });
  return { seen, db: { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db };
}

test("D1 store: putTaskState upserts one row per chat as the caller; markTaskDone closes by run id", async () => {
  const { seen, db } = fakeDb();
  await withUser(db, A, (tx) => putTaskState(tx, { userId: A, chatId: CHAT, runId: RUN, goal: "send hi to chinnu", site: "web.whatsapp.com", status: "open" }));
  const ins = seen.find((s) => s.sql.startsWith(`insert into "chat_task_state"`));
  assert.ok(ins, "insert");
  assert.match(ins.sql, /on conflict \("chat_id"\) do update/);
  assert.equal(ins.me, A, "app.user_id set before the write (RLS)");
  await withUser(db, A, (tx) => markTaskDone(tx, RUN, "web.whatsapp.com"));
  const up = seen.find((s) => s.sql.startsWith(`update "chat_task_state"`));
  assert.ok(up, "update");
  assert.ok(up.params.includes("done"));
  assert.ok(up.params.includes(RUN));
  await withUser(db, A, (tx) => chatTaskStateOf(tx, CHAT));
  assert.ok(seen.some((s) => s.sql.includes(`from "chat_task_state"`) && s.params.includes(CHAT)));
});
