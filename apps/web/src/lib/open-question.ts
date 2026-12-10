/**
 * D-choices R1 (incident 01a25e4a: the "Repository name" card was posted twice; one answer went to chat_values and was
 * never used by the run): ONE open question per value in a chat. Every need card (a `missing_data` card: the brain's
 * order-time ask, the explorer's ASK, the chat-answer re-post, a field edit, a replay MISSING_DATA hold) goes through
 * `appendCard`, and `appendCard` asks `openQuestion` first: a value already asked and not yet answered is never asked
 * again. The card that asks it is re-surfaced instead (moved to the bottom of the chat) and, when it was asked before
 * the run existed, bound to the run that asks now (so its answer reaches that run).
 *
 * "The same question": the same value name, or the same question words (the label before its first "." or ":", case
 * and punctuation do not count: the brain's "Repository name: to name it" and the explorer's "Repository name. The AI
 * needs this ..." are one question). Value-blind: names, labels and filled flags only; never a value.
 */
import { and, chatValues, desc, eq, messages, runs, runValueRows, sql, type Tx } from "@orchesh/db";
import { ORDER_MARK } from "./thread-window";

/** How far back a chat is read for an open question (its newest order bounds it first). */
const LOOK_BACK = 60;
const ENDED = new Set(["done", "failed", "stopped"]);

/** The words of a question, for "the same question": the label before its first "." or ":", lower case, letters and digits. */
export const questionWords = (label: string): string => (label.split(/[.:]/)[0] ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

type Item = { key: string; label: string; type: string; choices?: string[] };
type CardRow = { id: string; role: string; card: { t?: string; by?: string; data?: { runId?: string; items?: Item[] } } & Record<string, unknown> };

export type OpenQuestion = { messageId: string; key: string; runId?: string; type: string };

/** Is the asked `key` of a card still unanswered? A card of an ended run is closed. */
async function unanswered(tx: Tx, chatId: string, key: string, cardRun: string | undefined, askRun: string | undefined): Promise<boolean> {
  const runId = cardRun ?? askRun;
  if (runId) {
    const [r] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId)).limit(1);
    if (!r || ENDED.has(r.status)) return false;
    const row = (await runValueRows(tx, runId)).find((v) => v.name === key);
    if (row?.filled && row.valid) return false;
  }
  if (!cardRun) {
    const [c] = await tx.select({ id: chatValues.id }).from(chatValues).where(and(eq(chatValues.chatId, chatId), eq(chatValues.name, key))).limit(1);
    if (c) return false;
  }
  return true;
}

/**
 * The open need card of this chat that asks `name` (or the same question words), for the run `runId` (a card of
 * another run is not this question; a card asked before any run is, until it is answered). Only cards since the chat's
 * newest order count. null = not asked, or answered.
 */
export async function openQuestion(tx: Tx, chatId: string, o: { name: string; label?: string; runId?: string }): Promise<OpenQuestion | null> {
  if (!o.name.startsWith("session.")) return null; // files and pickers keep their own cards
  const words = o.label ? questionWords(o.label) : "";
  const rows = (await tx.select({ id: messages.id, role: messages.role, card: messages.card }).from(messages)
    .where(eq(messages.chatId, chatId)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(LOOK_BACK)) as CardRow[];
  for (const m of rows) {
    if (m.role === "user" && m.card?.[ORDER_MARK] === true) break; // an older order's questions are not this one's
    if (m.role !== "assistant" || m.card?.t !== "missing_data") continue;
    const cardRun = m.card.data?.runId;
    if (cardRun && o.runId && cardRun !== o.runId) continue;
    for (const it of m.card.data?.items ?? []) {
      if (!it.key.startsWith("session.")) continue;
      // Another NAME is the same question only against the brain's own ask (by "ai": its order-time ask names the value
      // before the explorer sees the page); two names of the explorer or of code are two values ("from date", "to date").
      const same = it.key === o.name || (m.card.by === "ai" && !!words && questionWords(it.label) === words);
      if (same && (await unanswered(tx, chatId, it.key, cardRun, o.runId))) return { messageId: m.id, key: it.key, type: it.type, ...(cardRun ? { runId: cardRun } : {}) };
    }
  }
  return null;
}

/**
 * Re-surfaces an open question: its card moves to the bottom of the chat (its time is now) and, when `runId` is given
 * and the card has no run yet, it is bound to that run (the answer then goes to the run, not to the chat).
 */
export async function resurface(tx: Tx, q: OpenQuestion, runId?: string): Promise<void> {
  const bind = runId && !q.runId ? sql`, card = jsonb_set(card, '{data,runId}', to_jsonb(${runId}::text))` : sql``;
  await tx.execute(sql`update messages set created_at = clock_timestamp()${bind} where id = ${q.messageId}`);
}

/** The open card's item for `q.key` becomes a choice with these options (the page's own labels). */
async function upgradeToChoice(tx: Tx, q: OpenQuestion, choices: string[]): Promise<void> {
  const [m] = await tx.select({ card: messages.card }).from(messages).where(eq(messages.id, q.messageId)).limit(1);
  const card = m?.card as CardRow["card"] | undefined;
  if (!card?.data?.items) return;
  const items = card.data.items.map((i) => (i.key === q.key ? { ...i, type: "choice", choices: choices.slice(0, 50) } : i));
  await tx.update(messages).set({ card: { ...card, data: { ...card.data, items } } }).where(eq(messages.id, q.messageId));
}

/**
 * For `appendCard`: a need card without the questions that are open already (each of those is re-surfaced). null =
 * every question of the card is open: nothing new is posted.
 */
export async function withoutOpenQuestions<C extends { t: string; data: unknown }>(tx: Tx, chatId: string, card: C): Promise<C | null> {
  if (card.t !== "missing_data") return card;
  const data = card.data as { runId?: string; items: Item[] };
  const keep: Item[] = [];
  const moved = new Set<string>();
  for (const it of data.items) {
    const q = await openQuestion(tx, chatId, { name: it.key, label: it.label, ...(data.runId ? { runId: data.runId } : {}) });
    if (!q) { keep.push(it); continue; }
    // A choice asked again for a value an open TEXT card asks: that card becomes the choice card (it keeps its buttons).
    if (it.type === "choice" && q.type !== "choice" && it.choices?.length) await upgradeToChoice(tx, q, it.choices);
    if (!moved.has(q.messageId)) { moved.add(q.messageId); await resurface(tx, q, data.runId); }
  }
  if (!keep.length) return null;
  return keep.length === data.items.length ? card : { ...card, data: { ...data, items: keep } };
}
