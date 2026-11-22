/** Chat persistence for Home (B7.1): chats + messages, every card checked by zChatCard on write and read (R13). */
import { chatWorkSession, chats, desc, eq, getWorkSession, messages, sql, subagents, type Tx } from "@orchesh/db";
import { zChatCard, type ChatCardData } from "@/components/cards/schema";

export type ChatRole = "user" | "assistant";
export interface ThreadMessage { id: string; role: ChatRole; card: ChatCardData | null }

/** Messages shown on Home (newest kept). */
const THREAD_LIMIT = 100;

// shortcut: one running chat per user (the latest); no chat list or "new chat" — upgrade: chat list in the side nav, chatId in the URL
async function latestChatId(tx: Tx): Promise<string | null> {
  const [c] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt)).limit(1);
  return c?.id ?? null;
}

export async function ensureChat(tx: Tx, userId: string): Promise<string> {
  const id = await latestChatId(tx);
  if (id) return id;
  const [c] = await tx.insert(chats).values({ userId }).returning({ id: chats.id });
  return c!.id;
}

/**
 * The work session a new run belongs to: `sessionId` when given (RLS: the caller's own), else the latest work
 * session of the current chat, else a new one titled after the soldier.
 */
export async function runSession(tx: Tx, userId: string, r: { sessionId?: string | null; subagentId?: string | null }) {
  if (r.sessionId) return getWorkSession(tx, r.sessionId);
  const chatId = await ensureChat(tx, userId);
  const [s] = r.subagentId ? await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, r.subagentId)).limit(1) : [];
  return chatWorkSession(tx, { userId, chatId, title: s?.name ?? "Session" });
}

/** Validates, then stores one card. Throws on an invalid card (a server bug, never shown). */
export async function appendCard(tx: Tx, userId: string, role: ChatRole, card: ChatCardData) {
  const valid = zChatCard.parse(card);
  const chatId = await ensureChat(tx, userId);
  // clock_timestamp, not now(): a user message and its reply share one tx, and now() is the tx start time.
  await tx.insert(messages).values({ userId, chatId, role, card: valid, createdAt: sql`clock_timestamp()` });
}

/** The latest chat's messages, oldest first. A stored card that no longer validates becomes null (shown as unreadable). */
export async function loadThread(tx: Tx): Promise<ThreadMessage[]> {
  const chatId = await latestChatId(tx);
  if (!chatId) return [];
  const rows = await tx.select({ id: messages.id, role: messages.role, card: messages.card }).from(messages)
    .where(eq(messages.chatId, chatId)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(THREAD_LIMIT);
  return rows.reverse().map((m) => ({
    id: m.id,
    role: m.role === "user" ? "user" : "assistant",
    card: zChatCard.safeParse(m.card).data ?? null,
  }));
}
