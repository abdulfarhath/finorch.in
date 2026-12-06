/**
 * loop 11.3 (SIMPLIFY_BRIEF 3.4), M6 (D-chat1): one chat is one conversation and one agent. A new chat starts only
 * with the "new chat" button (an empty chat); every message in it belongs to that chat's agent. Older chats and their
 * messages stay in the table and can be opened again (Home `/?chat=<id>`).
 */
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { chats, chatTaskState, runs, workSessions } from "./schema.ts";
import { defaultWorkSession, getWorkSession } from "./work-sessions.ts";

/** The user's current thread (RLS: the caller's own): the newest chat, or null before the first order. */
export async function currentChatId(tx: Tx): Promise<string | null> {
  const [c] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt), desc(chats.id)).limit(1);
  return c?.id ?? null;
}

/**
 * A new (empty) chat: the "new chat" button (M6 E1). The work session (the given one, else the user's hidden default) now points at it,
 * so the order's runs, waits and cards are found from this thread.
 */
export async function newOrderChat(tx: Tx, s: { userId: string; sessionId?: string | null }): Promise<string> {
  const [c] = await tx.insert(chats).values({ userId: s.userId }).returning({ id: chats.id });
  const session = s.sessionId ? await getWorkSession(tx, s.sessionId) : await defaultWorkSession(tx, { userId: s.userId, chatId: c!.id });
  if (session.chatId !== c!.id) await tx.update(workSessions).set({ chatId: c!.id }).where(eq(workSessions.id, session.id));
  return c!.id;
}

/** M6 E5: the name shown for a chat with no saved subagent and no order yet. */
export const NEW_CHAT_NAME = "New chat";
const NAME_MAX = 40;

/**
 * M6 E5: the name of a chat's agent: its title (the saved subagent's name), else its first order cut to 40 chars,
 * else "New chat". An order that was not kept ("(Order not kept: …)") is no name.
 */
export function chatNameOf(title: string | null | undefined, firstOrder: string | null | undefined): string {
  const t = title?.trim();
  if (t) return t.slice(0, 80);
  const o = firstOrder?.replace(/\s+/g, " ").trim();
  if (!o || o.startsWith("(")) return NEW_CHAT_NAME;
  return o.length > NAME_MAX ? `${o.slice(0, NAME_MAX - 1)}…` : o;
}

/** The first order of a chat: the oldest user message with the order mark (lib/thread-window ORDER_MARK = "order"). */
const firstOrderSql = (chatId: unknown) => sql<string | null>`(select m.card->'data'->>'markdown' from messages m
  where m.chat_id = ${chatId} and m.role = 'user' and m.card->>'order' = 'true' order by m.created_at asc limit 1)`;

/** M6 E5: one chat (RLS: the caller's own), with its agent's name; null when it is not the caller's. */
export async function chatHead(tx: Tx, chatId: string): Promise<{ id: string; name: string } | null> {
  const [c] = await tx.select({ id: chats.id, title: chats.title, first: firstOrderSql(chats.id) }).from(chats).where(eq(chats.id, chatId)).limit(1);
  return c ? { id: c.id, name: chatNameOf(c.title, c.first) } : null;
}

export type ChatListRow = { id: string; name: string; outcome: string | null; at: Date };

/** M6 E5: the caller's chats that have a message, newest first: name and the last run's outcome line. */
export async function chatList(tx: Tx, limit = 30): Promise<ChatListRow[]> {
  const rows = await tx.select({ id: chats.id, title: chats.title, at: chats.createdAt, first: firstOrderSql(chats.id), outcome: runs.outcome })
    .from(chats)
    .leftJoin(chatTaskState, eq(chatTaskState.chatId, chats.id))
    .leftJoin(runs, eq(runs.id, chatTaskState.runId))
    .where(sql`exists (select 1 from messages m where m.chat_id = ${chats.id})`)
    .orderBy(desc(chats.createdAt), desc(chats.id)).limit(limit);
  return rows.map((r) => ({ id: r.id, name: chatNameOf(r.title, r.first), outcome: r.outcome ?? null, at: r.at }));
}

/**
 * M6 E5: names the chat whose task ran `runId` (a subagent was saved from that run). `onlyEmpty`: keep a name the
 * chat already has (a chat that runs a saved subagent takes its name once).
 */
export async function nameChatOfRun(tx: Tx, runId: string, name: string, opts: { onlyEmpty?: boolean } = {}): Promise<void> {
  const [t] = await tx.select({ chatId: chatTaskState.chatId }).from(chatTaskState).where(eq(chatTaskState.runId, runId)).limit(1);
  if (!t) return;
  await tx.update(chats).set({ title: name.slice(0, 80) })
    .where(opts.onlyEmpty ? and(eq(chats.id, t.chatId), isNull(chats.title)) : eq(chats.id, t.chatId));
}
