/**
 * Panel feature 2 (0043 message_feedback): 👍 / 👎 on an agent message and the note after a 👎.
 * No database in the gate (as feedback.test.ts): the RLS proof reads the migration (owned table + orchesh_secure_tables,
 * whose owner_only policy 0001 proves), and a pg-proxy fake applies owner_only to check the store sets the user first.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { feedbackPlace, feedbackQuote, zFeedbackNote, zMessageReaction } from "@orchesh/shared";
import * as schema from "./schema.ts";
import { chatReactions, openFeedbackAsk, ReactionError, saveFeedbackNote, saveMessageReaction, setFeedbackAsk } from "./feedback.ts";
import { withUser, type Db, type Tx } from "./client.ts";

const A = "0190a000-0000-7000-8000-0000000000a1";
const B = "0190a000-0000-7000-8000-0000000000b1";
const CHAT = "0190a000-0000-7000-8000-0000000000c1";
const AGENT = "0190a000-0000-7000-8000-0000000000d1";
const RUN = "0190a000-0000-7000-8000-0000000000e1";
const MSG = "0190a000-0000-7000-8000-000000000101";
const ASK = "0190a000-0000-7000-8000-000000000102";
const MINE = "0190a000-0000-7000-8000-000000000103";
const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("payload: a reaction is a message id and a vote only; a note is 1-500 chars", () => {
  assert.ok(zMessageReaction.safeParse({ messageId: MSG, vote: "up" }).success);
  assert.ok(!zMessageReaction.safeParse({ messageId: MSG, vote: "up", approve: true }).success, "no other key (never an approval)");
  assert.ok(!zMessageReaction.safeParse({ messageId: "m1", vote: "up" }).success);
  assert.ok(!zMessageReaction.safeParse({ messageId: MSG, vote: "meh" }).success);
  assert.ok(zFeedbackNote.safeParse("Be shorter").success);
  assert.ok(!zFeedbackNote.safeParse("  ").success);
  assert.ok(!zFeedbackNote.safeParse("x".repeat(501)).success);
});

test("the 👎 question names the message by a short quote; the place is read from the card (ids only)", () => {
  assert.equal(feedbackQuote("I opened **WhatsApp** and searched [session.contact]."), "I opened WhatsApp and searched .");
  assert.equal(feedbackQuote("\n\n- Which chat should I open for the message to Chinnu at work?"), "Which chat should I open for the…");
  assert.equal(feedbackQuote(""), "");
  assert.equal(feedbackQuote("x".repeat(60)), `${"x".repeat(39)}…`, "no word end: cut at the limit");
  assert.deepEqual(feedbackPlace({ runId: RUN, stepNo: 3 }), { runId: RUN, stepId: "step-3" });
  assert.deepEqual(feedbackPlace({ doneAsk: { runId: RUN, stepId: "s-7" } }), { runId: RUN, stepId: "s-7" });
  assert.deepEqual(feedbackPlace({ runId: "not-a-uuid", facts: { stepNo: 2 } }), { runId: null, stepId: "step-2" });
  assert.deepEqual(feedbackPlace(null), { runId: null, stepId: null });
});

test("RLS: message_feedback is owned (user_id NOT NULL), secured with owner_only, and goes with its message or chat", () => {
  const sql = mig("0043_message_feedback.sql");
  assert.match(sql, /CREATE TABLE "message_feedback"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"message_id" uuid NOT NULL REFERENCES "messages"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"chat_id" uuid NOT NULL REFERENCES "chats"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"run_id" uuid REFERENCES "runs"\("id"\) ON DELETE SET NULL/);
  assert.match(sql, /CHECK \("note" IS NULL OR \("vote" = 'down'/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  assert.match(mig("0001_rls.sql"), /CREATE POLICY owner_only ON %I USING \(user_id = app_user_id\(\)\) WITH CHECK \(user_id = app_user_id\(\)\)/);
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string }[] };
  const e = journal.entries.find((x) => x.tag === "0043_message_feedback");
  assert.ok(e);
  // 0043 comes right after 0042 in the journal (later migrations follow it; 0044 browser_per_run is next).
  assert.equal(e.idx, journal.entries.find((x) => x.tag === "0042_ai_providers")!.idx + 1);
  assert.deepEqual(journal.entries.map((x) => x.idx), journal.entries.map((_, i) => i), "journal idx has no gap");
});

// shortcut: RLS is proved from the migration text and a fake that applies owner_only, not on a real Postgres — upgrade: run this test against a throwaway migrated database as the app role
type Row = Record<string, unknown>;

/** A fake Postgres: messages (with their chat's agent) and message_feedback, owner_only on user_id for both. */
function fakeDb() {
  const msgs: Row[] = [
    { id: MSG, user_id: A, chat_id: CHAT, role: "assistant", card: { t: "text", v: 1, by: "ai", data: { markdown: "Which chat should I open?", runId: RUN, stepNo: 2 } } },
    { id: MINE, user_id: A, chat_id: CHAT, role: "user", card: { t: "text", v: 1, data: { markdown: "hi" } } },
  ];
  const fb: Row[] = [];
  let me: string | null = null;
  const visible = <T extends Row>(rows: T[]) => rows.filter((r) => r.user_id === me);
  const setList = (q: string, params: unknown[]) => Object.fromEntries([...q.matchAll(/"(\w+)" = \$(\d+)/g)].map((m) => [m[1]!, params[Number(m[2]) - 1]]));
  const db = drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (/^(begin|commit|rollback)/.test(q)) return { rows: [] };
    if (q.includes("set_config('app.user_id'")) { me = params[0] as string; return { rows: [] }; }
    if (q.startsWith(`select "messages"."chat_id", "messages"."role"`)) {
      const m = visible(msgs).find((x) => x.id === params[0]);
      return { rows: m ? [[m.chat_id, m.role, m.card, AGENT]] : [] };
    }
    if (q.startsWith(`select "vote" from "message_feedback"`)) {
      return { rows: visible(fb).filter((r) => r.user_id === params[0] && r.message_id === params[1]).map((r) => [r.vote]) };
    }
    if (q.startsWith(`insert into "message_feedback"`)) {
      const names = [...q.match(/^insert into "message_feedback" \(([^)]*)\)/)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]!);
      const slots = q.match(/values \(([^)]*)\)/)![1]!.split(",").map((s) => s.trim());
      const r: Row = Object.fromEntries(names.map((n, i) => {
        const m = /^\$(\d+)$/.exec(slots[i]!);
        return [n, m ? params[Number(m[1]) - 1] : null];
      }));
      if (r.user_id !== me) throw new Error("new row violates row-level security policy");
      const old = fb.find((x) => x.user_id === r.user_id && x.message_id === r.message_id);
      if (old) {
        Object.assign(old, setList(q.slice(q.indexOf("do update set")), params));
        return { rows: [[old.id]] };
      }
      fb.push(r);
      return { rows: [[r.id]] };
    }
    if (q.startsWith(`update "message_feedback"`)) {
      const set = setList(q.slice(0, q.indexOf(" where ")), params);
      const where = setList(q.slice(q.indexOf(" where ")).replaceAll(`"message_feedback".`, ""), params);
      const hits = visible(fb).filter((r) => Object.entries(where).every(([k, v]) => r[k] === v) && (!q.includes(`"note" is null`) || r.note == null));
      for (const r of hits) Object.assign(r, set);
      return { rows: q.includes("returning") ? hits.map((r) => [r.id]) : [] };
    }
    if (q.startsWith(`select "id" from "messages"`)) {
      const ofChat = visible(msgs).filter((m) => m.chat_id === params[0]);
      return { rows: ofChat.slice(-1).map((m) => [m.id]) };
    }
    if (q.startsWith(`select "id" from "message_feedback"`)) {
      return { rows: visible(fb).filter((r) => r.ask_id === params[0] && r.vote === params[1] && r.note == null).map((r) => [r.id]) };
    }
    if (q.startsWith(`select "message_id", "vote" from "message_feedback"`)) {
      return { rows: visible(fb).filter((r) => r.chat_id === params[0]).map((r) => [r.message_id, r.vote]) };
    }
    throw new Error(`unexpected query: ${sql}`);
  }, { schema });
  const handle = { transaction: (fn: (tx: typeof db) => Promise<unknown>) => { me = null; return fn(db); } } as unknown as Db;
  return { db: handle, msgs, fb };
}

const as = <T>(db: Db, user: string, fn: (tx: Tx) => Promise<T>) => withUser(db, user, fn);

test("👍 keeps the vote only, with the place read from the stored message (author, agent, run, step)", async () => {
  const f = fakeDb();
  const r = await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "up" }));
  assert.deepEqual({ vote: r.vote, before: r.before, chatId: r.chatId, markdown: r.markdown }, { vote: "up", before: null, chatId: CHAT, markdown: "Which chat should I open?" });
  assert.equal(f.fb.length, 1);
  assert.deepEqual(
    { author: f.fb[0]!.author, agent: f.fb[0]!.agent_id, run: f.fb[0]!.run_id, step: f.fb[0]!.step_id, note: f.fb[0]!.note ?? null },
    { author: "ai", agent: AGENT, run: RUN, step: "step-2", note: null },
  );
  assert.deepEqual(await as(f.db, A, (tx) => chatReactions(tx, CHAT)), [{ messageId: MSG, vote: "up" }]);
});

test("👎 → question → the next answer is kept as the note, once; then the question is over", async () => {
  const f = fakeDb();
  const r = await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "down" }));
  assert.equal(r.before, null, "a new 👎: the app asks its question");
  f.msgs.push({ id: ASK, user_id: A, chat_id: CHAT, role: "assistant", card: { t: "text", v: 1, data: { markdown: "What should I change?" } } });
  await as(f.db, A, (tx) => setFeedbackAsk(tx, r.id, ASK));
  const open = await as(f.db, A, (tx) => openFeedbackAsk(tx, CHAT));
  assert.equal(open?.id, r.id);
  assert.equal(await as(f.db, A, (tx) => saveFeedbackNote(tx, open!.id, "  Ask me which chat first ")), true);
  assert.equal(f.fb[0]!.note, "Ask me which chat first");
  assert.equal(await as(f.db, A, (tx) => openFeedbackAsk(tx, CHAT)), null, "answered: no open question");
  assert.equal(await as(f.db, A, (tx) => saveFeedbackNote(tx, r.id, "again")), false, "kept once");
  const again = await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "down" }));
  assert.equal(again.before, "down", "a second 👎 asks nothing new");
  await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "up" }));
  assert.deepEqual([f.fb[0]!.vote, f.fb[0]!.note, f.fb[0]!.ask_id], ["up", null, null], "a 👍 clears the note");
});

test("the question is over once anything else is said in the chat", async () => {
  const f = fakeDb();
  const r = await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "down" }));
  f.msgs.push({ id: ASK, user_id: A, chat_id: CHAT, role: "assistant", card: {} });
  await as(f.db, A, (tx) => setFeedbackAsk(tx, r.id, ASK));
  f.msgs.push({ id: "0190a000-0000-7000-8000-000000000104", user_id: A, chat_id: CHAT, role: "assistant", card: {} });
  assert.equal(await as(f.db, A, (tx) => openFeedbackAsk(tx, CHAT)), null);
});

test("only an agent message takes a reaction; another user sees and changes nothing", async () => {
  const f = fakeDb();
  await assert.rejects(as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MINE, vote: "down" })), ReactionError);
  await as(f.db, A, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "down" }));
  await assert.rejects(as(f.db, B, (tx) => saveMessageReaction(tx, B, { messageId: MSG, vote: "up" })), ReactionError, "B cannot see A's message");
  assert.deepEqual(await as(f.db, B, (tx) => chatReactions(tx, CHAT)), []);
  assert.equal(await as(f.db, B, (tx) => saveFeedbackNote(tx, f.fb[0]!.id as string, "hack")), false);
  await assert.rejects(as(f.db, B, (tx) => saveMessageReaction(tx, A, { messageId: MSG, vote: "up" })), "a row for another user is refused");
  assert.equal(f.fb[0]!.vote, "down");
});
