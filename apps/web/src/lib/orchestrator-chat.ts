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
  and, chats, currentChatId, defaultWorkSession, desc, eq, getWorkSession, isTerminal, messages, runs, sql, workSessions, type Tx,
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
  // Replay-lists C: one run_progress card per run, whoever writes it (chat start, run API, the loop's first load). A
  // second write (the copy sheet shown again) moves the run's one card to the newest place instead of adding one.
  const runId = role === "assistant" ? runIdOf(r.card) : undefined;
  if (r.card.t === "run_progress" && runId) {
    const had = await progressCardOf(tx, runId);
    if (had) {
      await tx.update(messages).set({ createdAt: sql`clock_timestamp()` }).where(eq(messages.id, had));
      return;
    }
  }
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
  // Replay-lists D: the live progress card renders the run as it is NOW, so it must not sit above a later card of its own
  // run that it depends on (an ask for the song): it moves to the newest place, below that card. The run's end cards
  // (result, error) stay below it, as they always were.
  if (runId && r.card.t !== "run_progress" && !PROGRESS_STAYS.has(r.card.t) && (await liveRun(tx, runId))) {
    await tx.update(messages).set({ createdAt: sql`clock_timestamp()` })
      .where(and(eq(messages.chatId, chatId), sql`${messages.card}->>'t' = 'run_progress' and ${messages.card}->'data'->>'runId' = ${runId}`));
  }
}

// shortcut: the progress card "moves" by a new created_at (the thread is ordered by it); an open page sees the move at its next refresh (5 s while a run is live) — upgrade: a `position` column or a client-side pin of the live card to the run's newest card
/** Replay-lists D: cards of a run that do not move its progress card below them (the run's end: it reads above them). */
const PROGRESS_STAYS: ReadonlySet<string> = new Set(["result", "error"]);

/** True while the run goes on (a card after its end, a save card of a draft version, leaves the progress card where it is). */
async function liveRun(tx: Tx, runId: string): Promise<boolean> {
  const [run] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
  return !!run && !isTerminal(run.status);
}

/** The run a code card belongs to (`data.runId`), if any. */
const runIdOf = (card: TemplateCardValue): string | undefined => {
  const id = (card.data as { runId?: unknown } | undefined)?.runId;
  return typeof id === "string" && id ? id : undefined;
};

// shortcut: the run's progress card is found by a JSON scan of messages (card->data->runId), no index, under the user's RLS — upgrade: an expression index on (card->'data'->>'runId') or a run_id column on messages
/** The run's run_progress card (any chat: the run has one), or undefined. */
async function progressCardOf(tx: Tx, runId: string): Promise<string | undefined> {
  const [m] = await tx.select({ id: messages.id }).from(messages)
    .where(sql`${messages.card}->>'t' = 'run_progress' and ${messages.card}->'data'->>'runId' = ${runId}`).limit(1);
  return m?.id;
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
