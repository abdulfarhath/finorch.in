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
import { chatNameOf, currentChatId, NEW_CHAT_NAME, newOrderChat } from "./chats.ts";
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

test("M6 E1: the new chat button makes an empty chat that currentChatId returns (no message is written)", async () => {
  const f = fakeDb(); // the fake throws on any other query, so a message insert would fail the test
  const old = await newOrderChat(f.db, { userId: USER });
  const fresh = await newOrderChat(f.db, { userId: USER });
  assert.notEqual(fresh, old);
  assert.equal(await currentChatId(f.db), fresh, "Home opens the new empty chat");
  assert.equal(f.sessions[0]!.chat_id, fresh);
});

test("M6 E5: a chat's name: the saved subagent's name, else its first order cut to 40 chars, else New chat", () => {
  assert.equal(chatNameOf("WhatsApp hi sender", "send hi to chinnu"), "WhatsApp hi sender");
  assert.equal(chatNameOf(null, "send hi to chinnu on whatsapp"), "send hi to chinnu on whatsapp");
  const long = chatNameOf(null, "search amazon for running shoes size 9 under 3000 rupees");
  assert.equal(long.length, 40);
  assert.ok(long.endsWith("…"));
  assert.equal(chatNameOf(null, null), NEW_CHAT_NAME);
  assert.equal(chatNameOf("  ", "(Order not kept: it looked like personal data.)"), NEW_CHAT_NAME);
});
