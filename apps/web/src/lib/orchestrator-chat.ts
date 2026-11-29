/**
 * Commander chat persistence (FX4.2 / FX4.4): chats + messages. Each message stores ONE card as
 * `{t, v, data, by, tok, enriched_at}` in `messages.card` (jsonb, no migration): the template envelope checked by
 * `parseTemplate` on write and on read, plus who produced it (router / ai / code) and the AI tokens it cost.
 * A user's order is stored as a `text` card with role "user".
 *
 * Stored cards from before FX4.2 (`{card: …}`) do not parse and show as the `text` fallback (FIX_DECISIONS).
 */
import { z } from "zod";
import {
  chatWorkSession, chats, createWorkSession, desc, eq, getWorkSession, isTerminal, messages, runs, sql, subagents, workSessions,
  type Tx,
} from "@orchesh/db";
import { parseTemplate, textFallback, type TemplateCardValue } from "@/components/templates/parse";
import { enrichCard, LIVE_TEMPLATES } from "./cards/enrich";
import { fromLastOrder, ORDER_MARK } from "./thread-window";

export type ChatRole = "user" | "assistant";
/** Who made a card: the 0-token router, the AI (`show_card`), or server code. */
export type CardBy = "router" | "ai" | "code";
export interface ThreadMessage {
  id: string;
  role: ChatRole;
  card: TemplateCardValue;
  by: CardBy;
  /** AI tokens spent on this card (0 for router and code). */
  tok: number;
  at: string;
}

const zMeta = z.object({ by: z.enum(["router", "ai", "code"]).catch("code"), tok: z.number().int().min(0).catch(0) });

/** Messages shown in the chat (newest kept). */
const THREAD_LIMIT = 100;

// shortcut: one running chat per user (the latest) unless a session names its chat — upgrade: chat list in the side nav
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

/** The chat of a work session (linked on first use), or the latest chat. */
export async function chatOf(tx: Tx, userId: string, sessionId?: string | null): Promise<string> {
  if (!sessionId) return ensureChat(tx, userId);
  const s = await getWorkSession(tx, sessionId);
  if (s.chatId) return s.chatId;
  const [c] = await tx.insert(chats).values({ userId, title: s.title }).returning({ id: chats.id });
  await tx.update(workSessions).set({ chatId: c!.id }).where(eq(workSessions.id, s.id));
  return c!.id;
}

/** The chat's current work session (latest), or a new one titled `title`. */
export async function currentSession(tx: Tx, userId: string, chatId: string, title: string) {
  return chatWorkSession(tx, { userId, chatId, title: title.slice(0, 80) });
}

/**
 * The session a new run goes into: the chat's current session, or a new session in the same chat when the
 * current one already has a run in progress (one active run per session, D-20).
 */
export async function freeSession(tx: Tx, userId: string, chatId: string, title: string) {
  const s = await currentSession(tx, userId, chatId, title);
  const [active] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.sessionId, s.id))
    .orderBy(desc(runs.createdAt)).limit(1);
  if (!active || isTerminal(active.status)) return s;
  return createWorkSession(tx, { userId, chatId, title: title.slice(0, 80) });
}

/**
 * The work session a new run belongs to (POST /api/runs): `sessionId` when given (RLS: the caller's own), else the
 * latest work session of the current chat, else a new one titled after the soldier.
 */
export async function runSession(tx: Tx, userId: string, r: { sessionId?: string | null; subagentId?: string | null }) {
  if (r.sessionId) return getWorkSession(tx, r.sessionId);
  const chatId = await ensureChat(tx, userId);
  const [s] = r.subagentId ? await tx.select({ name: subagents.name }).from(subagents).where(eq(subagents.id, r.subagentId)).limit(1) : [];
  return chatWorkSession(tx, { userId, chatId, title: s?.name ?? "Session" });
}

/**
 * Validates, enriches (assistant cards: facts from the DB, never from the producer) and stores one card.
 * Throws on an invalid card (a server bug, never shown). `chatId` defaults to the latest chat.
 */
export async function appendCard(
  tx: Tx,
  userId: string,
  role: ChatRole,
  card: TemplateCardValue,
  meta: { by?: CardBy; tok?: number; chatId?: string; order?: true } = {},
) {
  const r = parseTemplate(card);
  if (!r.ok) throw new Error(`appendCard: invalid ${card.t} card: ${r.error.slice(0, 200)}`);
  const stored = role === "assistant" ? await enrichCard(tx, r.card) : r.card;
  const chatId = meta.chatId ?? (await ensureChat(tx, userId));
  // clock_timestamp, not now(): a user message and its reply share one tx, and now() is the tx start time.
  await tx.insert(messages).values({
    userId, chatId, role, createdAt: sql`clock_timestamp()`,
    card: {
      ...stored, by: meta.by ?? "code", tok: meta.tok ?? 0, enriched_at: new Date().toISOString(),
      ...(meta.order ? { [ORDER_MARK]: true } : {}),
    },
  });
}

/** Text card helper (code-made). */
export const textCard = (markdown: string): TemplateCardValue => ({ t: "text", v: 1, data: { markdown: markdown.slice(0, 1200) } });

/**
 * A chat's messages from its last order on (loop 4.4), oldest first. Live cards (run progress, your turn) get fresh
 * facts. Older messages stay in the table.
 */
export async function loadThread(tx: Tx, chatId?: string | null): Promise<ThreadMessage[]> {
  const id = chatId ?? (await latestChatId(tx));
  if (!id) return [];
  const rows = await tx.select({ id: messages.id, role: messages.role, card: messages.card, at: messages.createdAt }).from(messages)
    .where(eq(messages.chatId, id)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(THREAD_LIMIT);
  const out: ThreadMessage[] = [];
  for (const m of fromLastOrder(rows).reverse()) {
    const raw = (m.card ?? {}) as Record<string, unknown>;
    const parsed = parseTemplate({ t: raw.t, v: raw.v, data: raw.data });
    let card = parsed.ok ? parsed.card : textFallback();
    if (parsed.ok && LIVE_TEMPLATES.has(card.t)) card = await enrichCard(tx, card);
    const meta = zMeta.parse(raw);
    out.push({ id: m.id, role: m.role === "user" ? "user" : "assistant", card, by: meta.by, tok: meta.tok, at: m.at.toISOString() });
  }
  return out;
}
