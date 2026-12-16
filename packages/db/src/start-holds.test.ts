/**
 * D-startcard2 (0046 start_holds, SHORTCUTS 413 closed): the chat-start card's held start in the database. No database in the
 * gate (as browser-runs.test.ts): the RLS proof reads the migration, and a pg-proxy fake keeps the rows and applies each
 * query's WHERE, so the single-use take (one UPDATE) and the 30 min expiry are checked by behaviour. The bench
 * (startcard.bench.ts) runs the same code on PGlite with every real migration.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import * as schema from "./schema.ts";
import type { Tx } from "./client.ts";
import { START_HOLD_MS, dropHoldOf, holdStartAt, holdWaitsSince, openHoldOf, setHoldPlan, takeHeldStartAt } from "./start-holds.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");
const A = "0190a000-0000-7000-8000-0000000000a1";
const B = "0190a000-0000-7000-8000-0000000000b1";
const CHAT = "0190a000-0000-7000-8000-0000000000c1";
const CHAT2 = "0190a000-0000-7000-8000-0000000000c2";
const M1 = "0190a000-0000-7000-8000-000000000101";
const M2 = "0190a000-0000-7000-8000-000000000102";
const START = { kind: "training", input: { taskText: "message chinnu saying hi on whatsapp" } };

test("0046: start_holds is owned, secured (owner_only), one per chat, goes with its chat and its card; the journal has no gap", () => {
  const sql = mig("0046_start_holds.sql");
  assert.match(sql, /CREATE TABLE "start_holds" \([\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"chat_id" uuid NOT NULL REFERENCES "chats"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"message_id" uuid NOT NULL REFERENCES "messages"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /CONSTRAINT "start_holds_chat_id_unique" UNIQUE \("chat_id"\)/);
  assert.match(sql, /CHECK \("expires_at" > "held_at"\)/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  assert.match(mig("0001_rls.sql"), /CREATE POLICY owner_only ON %I USING \(user_id = app_user_id\(\)\) WITH CHECK \(user_id = app_user_id\(\)\)/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  const e = journal.entries.find((x) => x.tag === "0046_start_holds");
  assert.ok(e);
  assert.equal(e.idx, journal.entries.find((x) => x.tag === "0045_browser_per_run")!.idx + 1);
  assert.deepEqual(journal.entries.map((x) => x.idx), journal.entries.map((_, i) => i), "journal idx has no gap");
});

// shortcut: the single-use take is checked on a pg-proxy fake that applies each query's WHERE, not on a real Postgres — upgrade: run against a throwaway migrated database as the app role
type Row = Record<string, unknown>;
/** A fake Postgres with start_holds only. Conditions: =, >, >=, <, is null, and one `(a = $1 or b < $2)` group. */
function fakeDb() {
  const rows: Row[] = [];
  const at = (v: unknown) => new Date(v as string | Date).getTime();
  const one = (p: string, params: unknown[]) => (r: Row): boolean => {
    const arg = (n: string) => params[Number(n) - 1];
    let m = /^"start_holds"\."(\w+)" = \$(\d+)$/.exec(p);
    if (m) return r[m[1]!] === arg(m[2]!);
    m = /^"start_holds"\."(\w+)" (>=|>|<) \$(\d+)$/.exec(p);
    if (m) {
      const a = at(r[m[1]!]), b = at(arg(m[3]!));
      return m[2] === ">=" ? a >= b : m[2] === ">" ? a > b : a < b;
    }
    m = /^"start_holds"\."(\w+)" is null$/.exec(p);
    if (m) return r[m[1]!] == null;
    throw new Error(`fake: unknown condition ${p}`);
  };
  const cond = (q: string, params: unknown[]) => {
    const w = q.slice(q.indexOf(" where ") + 7).replace(/ returning .*$/, "").replace(/ limit \$\d+$/, "").replace(/^\((.*)\)$/, "$1");
    const parts = w.split(/ and (?![^()]*\))/).map((p) => p.trim());
    return (r: Row) => parts.every((p) => {
      const g = /^\((.*)\)$/.exec(p);
      return g ? g[1]!.split(" or ").some((x) => one(x.trim(), params)(r)) : one(p, params)(r);
    });
  };
  const db = drizzle(async (sql, params) => {
    if (sql.startsWith("insert")) {
      const names = [...sql.match(/\(([^)]*)\) values/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const slots = sql.match(/values \((.*)\)$/)![1]!.split(",").map((s) => s.trim());
      const r: Row = Object.fromEntries(names.map((n, i) => [n, /^\$(\d+)$/.test(slots[i]!) ? params[Number(slots[i]!.slice(1)) - 1] : null]));
      if (typeof r.start === "string") r.start = JSON.parse(r.start);
      if (rows.some((x) => x.chat_id === r.chat_id)) throw new Error("duplicate key value violates unique constraint \"start_holds_chat_id_unique\"");
      rows.push(r);
      return { rows: [] };
    }
    if (sql.startsWith("delete")) {
      const hit = cond(sql, params);
      for (let i = rows.length - 1; i >= 0; i--) if (hit(rows[i]!)) rows.splice(i, 1);
      return { rows: [] };
    }
    if (sql.startsWith("select")) {
      const cols = [...sql.slice(0, sql.indexOf(" from ")).matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      return { rows: rows.filter(cond(sql, params)).map((r) => cols.map((c) => r[c])) };
    }
    if (sql.startsWith("update")) {
      const hits = rows.filter(cond(sql, params));
      const setPart = sql.slice(sql.indexOf(" set ") + 5, sql.indexOf(" where "));
      for (const r of hits) {
        for (const m of setPart.matchAll(/"(\w+)" = \$(\d+)/g)) {
          const v = params[Number(m[2]) - 1];
          r[m[1]!] = m[1] === "plan" && typeof v === "string" ? JSON.parse(v) : v;
        }
      }
      const ret = sql.includes(" returning ") ? [...sql.slice(sql.indexOf(" returning ")).matchAll(/"(\w+)"/g)].map((m) => m[1]!) : [];
      return { rows: hits.map((r) => ret.map((c) => (typeof r[c] === "object" && r[c] !== null ? JSON.stringify(r[c]) : r[c]))) };
    }
    throw new Error(`fake: unexpected ${sql}`);
  }, { schema });
  return { tx: db as unknown as Tx, rows };
}

const t0 = new Date("2026-12-16T10:00:00Z");
const after = (ms: number) => new Date(t0.getTime() + ms);

// start-hold-single-use
test("a held start is taken once, by its own card's press only; a second press, another user's try and an older card take nothing", async () => {
  const f = fakeDb();
  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, start: START, now: t0 });
  assert.equal(f.rows.length, 1);
  assert.equal(await takeHeldStartAt(f.tx, { userId: B, chatId: CHAT, messageId: M1, now: after(1000) }), null, "another user");
  assert.equal(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M2, now: after(1000) }), null, "another card");
  assert.deepEqual(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(2000) }), { start: START }, "the card's own press");
  assert.equal(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(3000) }), null, "a second press");
});

// start-hold-expiry
test("the hold lapses after 30 min; a newer card in the chat replaces it; this user's lapsed holds go on the next hold", async () => {
  const f = fakeDb();
  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, start: START, now: t0 });
  assert.equal(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(START_HOLD_MS + 1) }), null, "lapsed");
  assert.equal(await holdWaitsSince(f.tx, { userId: A, chatId: CHAT, since: t0, now: after(START_HOLD_MS + 1) }), false);

  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M2, start: { kind: "replay", subagentId: M1 }, now: after(START_HOLD_MS + 5) });
  assert.equal(f.rows.length, 1, "one hold per chat");
  assert.equal(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(START_HOLD_MS + 6) }), null, "the old card is closed");

  await holdStartAt(f.tx, { userId: A, chatId: CHAT2, messageId: M1, start: START, now: after(3 * START_HOLD_MS) });
  assert.deepEqual(f.rows.map((r) => r.chat_id), [CHAT2], "the lapsed hold of the other chat went");
});

// start-hold-plan-and-since
test("the plan goes on the hold this order posted only; 'waits since' sees only a hold posted from then; a drop closes the chat", async () => {
  const f = fakeDb();
  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, start: START, now: t0 });
  await setHoldPlan(f.tx, { userId: A, chatId: CHAT, plan: ["Open WhatsApp", "Find Chinnu"], since: after(1) });
  assert.equal(f.rows[0]!.plan ?? null, null, "an older card gets no plan");
  assert.equal(await holdWaitsSince(f.tx, { userId: A, chatId: CHAT, since: after(1), now: after(2) }), false);
  assert.equal(await holdWaitsSince(f.tx, { userId: A, chatId: CHAT, since: t0, now: after(2) }), true);
  await setHoldPlan(f.tx, { userId: A, chatId: CHAT, plan: ["Open WhatsApp", "Find Chinnu"], since: t0 });
  assert.deepEqual(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(3) }), { start: START, plan: ["Open WhatsApp", "Find Chinnu"] });

  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M2, start: START, now: after(10) });
  await dropHoldOf(f.tx, { userId: B, chatId: CHAT });
  assert.equal(f.rows.length, 1, "another user drops nothing");
  await dropHoldOf(f.tx, { userId: A, chatId: CHAT });
  assert.equal(f.rows.length, 0);
  assert.equal(await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M2, now: after(11) }), null, "a press after the drop: closed");
});

// typed-answer-reads-the-open-hold (D-startcard3)
test("the open hold names its card (for a typed answer); a taken, lapsed or other user's hold is not open", async () => {
  const f = fakeDb();
  await holdStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, start: START, now: t0 });
  assert.deepEqual(await openHoldOf(f.tx, { userId: A, chatId: CHAT, now: after(1) }), { messageId: M1 });
  assert.equal(await openHoldOf(f.tx, { userId: B, chatId: CHAT, now: after(1) }), null);
  assert.equal(await openHoldOf(f.tx, { userId: A, chatId: CHAT, now: after(START_HOLD_MS + 1) }), null, "lapsed");
  await takeHeldStartAt(f.tx, { userId: A, chatId: CHAT, messageId: M1, now: after(2) });
  assert.equal(await openHoldOf(f.tx, { userId: A, chatId: CHAT, now: after(3) }), null, "taken");
});
