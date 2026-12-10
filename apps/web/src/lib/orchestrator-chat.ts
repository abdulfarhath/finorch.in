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
  chats, currentChatId, defaultWorkSession, desc, eq, getWorkSession, messages, sql, workSessions, type Tx,
} from "@orchesh/db";
import { parseTemplate, textFallback, type TemplateCardValue } from "@/components/templates/parse";
import { enrichCard, LIVE_TEMPLATES } from "./cards/enrich";
import { fromLastOrder, ORDER_MARK } from "./thread-window";
import { withoutOpenQuestions } from "./open-question";

type ChatRole = "user" | "assistant";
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

/** The current thread (loop 11.3: the newest order's chat), made when there is none yet. */
async function ensureChat(tx: Tx, userId: string): Promise<string> {
  const id = await currentChatId(tx);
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

/**
 * loop 11.2 (SIMPLIFY_BRIEF 3.3): the session every order, run and upload goes into: the user's one hidden default
 * session, made on first use (linked to the current chat). One active run per session (D-20) now means one run at
 * a time per user (D-139).
 */
export async function userSession(tx: Tx, userId: string) {
  return defaultWorkSession(tx, { userId, chatId: await ensureChat(tx, userId) });
}

/** The work session a new run belongs to (POST /api/runs): `sessionId` when given (RLS: the caller's own), else the default one. */
export async function runSession(tx: Tx, userId: string, r: { sessionId?: string | null }) {
  return r.sessionId ? getWorkSession(tx, r.sessionId) : userSession(tx, userId);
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
  meta: { by?: CardBy; tok?: number; chatId?: string; order?: true; id?: string } = {},
) {
  const r = parseTemplate(card);
  if (!r.ok) throw new Error(`appendCard: invalid ${card.t} card: ${r.error.slice(0, 200)}`);
  const chatId = meta.chatId ?? (await ensureChat(tx, userId));
  // D-choices R1: one open question per value in a chat. A need card never asks again what an open card asks: that
  // card is re-surfaced (and bound to the run that asks now); only the questions not open yet are posted.
  const fresh = role === "assistant" ? await withoutOpenQuestions(tx, chatId, r.card) : r.card;
  if (!fresh) return;
  const stored = role === "assistant" ? await enrichCard(tx, fresh) : fresh;
  // clock_timestamp, not now(): a user message and its reply share one tx, and now() is the tx start time.
  // D-rev22 (5): `id` = the client's message id (one order box submit): sent twice, it is stored once.
  await tx.insert(messages).values({
    ...(meta.id ? { id: meta.id } : {}),
    userId, chatId, role, createdAt: sql`clock_timestamp()`,
    card: {
      ...stored, by: meta.by ?? "code", tok: meta.tok ?? 0, enriched_at: new Date().toISOString(),
      ...(meta.order ? { [ORDER_MARK]: true } : {}),
    },
  }).onConflictDoNothing();
}

/** Text card helper (code-made). */
export const textCard = (markdown: string): TemplateCardValue => ({ t: "text", v: 1, data: { markdown: markdown.slice(0, 1200) } });

/**
 * A chat's messages from its last order on (loop 4.4), oldest first. Live cards (run progress, your turn) get fresh
 * facts. Older messages stay in the table.
 */
export async function loadThread(tx: Tx, chatId?: string | null): Promise<ThreadMessage[]> {
  const id = chatId ?? (await currentChatId(tx));
  if (!id) return [];
  const rows = await tx.select({ id: messages.id, role: messages.role, card: messages.card, at: messages.createdAt }).from(messages)
    .where(eq(messages.chatId, id)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(THREAD_LIMIT);
  const out: ThreadMessage[] = [];
  for (const m of fromLastOrder(rows).reverse()) {
    const raw = (m.card ?? {}) as Record<string, unknown>;
    const parsed = parseTemplate({ t: raw.t, v: raw.v, data: raw.data });
    let card = parsed.ok ? parsed.card : textFallback();
    if (parsed.ok && (LIVE_TEMPLATES.has(card.t) || (card.t === "text" && (card.data as { list?: unknown }).list))) card = await enrichCard(tx, card); // #6: the list card is live
    const meta = zMeta.parse(raw);
    out.push({ id: m.id, role: m.role === "user" ? "user" : "assistant", card, by: meta.by, tok: meta.tok, at: m.at.toISOString() });
  }
  return out;
}
