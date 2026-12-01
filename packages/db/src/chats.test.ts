/**
 * loop 11.3 (SIMPLIFY_BRIEF 3.4): one thread per order. A new order opens a new chat, the user's session points at
 * it (so the order's runs, waits and cards show there), and Home's current thread is that chat only.
 * No database: a pg-proxy drizzle client answers from in-memory `chats` and `work_sessions` tables.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import { currentChatId, newOrderChat } from "./chats.ts";
import type { Tx } from "./client.ts";

const USER = "0190a000-0000-7000-8000-000000000031";
const sessionCols = Object.values(getTableColumns(schema.workSessions)).map((c) => c.name);
type Row = Record<string, unknown>;

function fakeDb() {
  const chats: string[] = [];
  const sessions: Row[] = [];
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (q.includes(`from "users"`)) return { rows: [] };
    if (q.includes(`insert into "chats"`)) {
      const id = `0190a000-0000-7000-8000-00000000020${chats.length + 1}`;
      chats.push(id);
      return { rows: [[id]] };
    }
    if (q.includes(`from "chats"`)) return { rows: chats.slice(-1).map((id) => [id]) };
    if (q.includes(`insert into "work_sessions"`)) {
      const now = new Date().toISOString();
      const r: Row = {
        id: "0190a000-0000-7000-8000-000000000301", user_id: USER, title: "default", chat_id: chats.at(-1) ?? null,
        bind_salt: "s", delete_after: now, created_at: now, updated_at: now,
      };
      sessions.push(r);
      return { rows: [sessionCols.map((n) => r[n] ?? null)] };
    }
    if (q.startsWith(`update "work_sessions"`)) {
      const p = params as string[];
      const chatId = p.find((v) => chats.includes(v));
      const id = p.at(-1);
      for (const s of sessions) if (s.id === id) s.chat_id = chatId;
      return { rows: [] };
    }
    if (q.includes(`from "work_sessions"`)) return { rows: sessions.slice(-1).map((r) => sessionCols.map((n) => r[n] ?? null)) };
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  return { db: db as unknown as Tx, chats, sessions };
}

test("a new order opens a new thread; Home shows only that thread", async () => {
  const f = fakeDb();
  const first = await newOrderChat(f.db, { userId: USER });
  assert.equal(await currentChatId(f.db), first);
  assert.equal(f.sessions[0]!.chat_id, first, "the session's runs show in the first order's thread");
  const second = await newOrderChat(f.db, { userId: USER });
  assert.notEqual(second, first, "a second order gets its own thread");
  assert.equal(await currentChatId(f.db), second, "Home shows the newest order's thread only");
  assert.equal(f.sessions.length, 1, "still one hidden session");
  assert.equal(f.sessions[0]!.chat_id, second, "the session now points at the new thread");
});

test("no order yet: no current thread", async () => {
  assert.equal(await currentChatId(fakeDb().db), null);
});
