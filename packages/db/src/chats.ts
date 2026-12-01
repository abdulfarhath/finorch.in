/**
 * loop 11.3 (SIMPLIFY_BRIEF 3.4): one thread per order. Each new order opens its own chat, so Home shows that
 * order's thread and never has to cut an endless one. Older chats and their messages stay in the table.
 */
import { desc, eq } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { chats, workSessions } from "./schema.ts";
import { defaultWorkSession, getWorkSession } from "./work-sessions.ts";

/** The user's current thread (RLS: the caller's own): the newest chat, or null before the first order. */
export async function currentChatId(tx: Tx): Promise<string | null> {
  const [c] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt), desc(chats.id)).limit(1);
  return c?.id ?? null;
}

/**
 * A new chat for a new order. The work session (the given one, else the user's hidden default) now points at it,
 * so the order's runs, waits and cards are found from this thread.
 */
export async function newOrderChat(tx: Tx, s: { userId: string; sessionId?: string | null }): Promise<string> {
  const [c] = await tx.insert(chats).values({ userId: s.userId }).returning({ id: chats.id });
  const session = s.sessionId ? await getWorkSession(tx, s.sessionId) : await defaultWorkSession(tx, { userId: s.userId, chatId: c!.id });
  if (session.chatId !== c!.id) await tx.update(workSessions).set({ chatId: c!.id }).where(eq(workSessions.id, session.id));
  return c!.id;
}
