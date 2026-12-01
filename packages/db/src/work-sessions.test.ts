/**
 * loop 11.2 (SIMPLIFY_BRIEF 3.3): one hidden default work session per user, made on first use. Two orders by a new
 * user share one session. No database: a pg-proxy drizzle client answers from an in-memory `work_sessions` table.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { defaultWorkSession } from "./work-sessions.ts";
import type { Tx } from "./client.ts";

const USER = "0190a000-0000-7000-8000-000000000021";
const CHAT = "0190a000-0000-7000-8000-000000000022";
const cols = Object.values(getTableColumns(schema.workSessions)).map((c) => c.name);
type Row = Record<string, unknown>;

function fakeDb() {
  const rows: Row[] = [];
  let inserts = 0;
  const db = drizzle(async (sql) => {
    const q = sql.toLowerCase();
    if (q.includes(`from "users"`)) return { rows: [] };
    if (q.includes(`insert into "work_sessions"`)) {
      inserts++;
      const r: Row = {
        id: `0190a000-0000-7000-8000-00000000010${inserts}`, user_id: USER, title: "default", chat_id: CHAT, bind_salt: "s",
        delete_after: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
      };
      rows.push(r);
      return { rows: [cols.map((n) => r[n] ?? null)] };
    }
    if (q.includes(`from "work_sessions"`)) return { rows: rows.slice(-1).map((r) => cols.map((n) => r[n] ?? null)) };
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { db: db as unknown as Tx, inserts: () => inserts };
}

test("two orders by a new user share one session", async () => {
  const f = fakeDb();
  const first = await defaultWorkSession(f.db, { userId: USER, chatId: CHAT });
  const second = await defaultWorkSession(f.db, { userId: USER, chatId: CHAT });
  assert.equal(second.id, first.id);
  assert.equal(f.inserts(), 1, "made once, on first use");
});
