/**
 * loop 8.5: thumbs up/down on the `result` card. Panel feature 2 (0043): 👍 / 👎 on an agent message and the user's
 * note after a 👎 (their own words, checked for personal data by the app before it comes here). Call inside `withUser`
 * (the web app: `withRequestUser`), so RLS (owner_only) shows and accepts only the caller's rows. Nothing here is sent
 * to the AI, and nothing here approves or moves a run.
 */
import { and, desc, eq, isNull } from "drizzle-orm";
import { FEEDBACK_AUTHORS, feedbackPlace, zFeedbackNote, zMessageReaction, zRunFeedback, type FeedbackAuthor } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { chats, messageFeedback, messages, runFeedback } from "./schema.ts";

/** Saves (or replaces) the caller's vote on one run. Throws on a payload that is not ids and codes. */
export async function saveRunFeedback(tx: Tx, userId: string, input: unknown): Promise<void> {
  const f = zRunFeedback.parse(input);
  const reason = f.vote === "down" ? (f.reason ?? null) : null;
  await tx.insert(runFeedback).values({ userId, runId: f.runId, vote: f.vote, reason })
    .onConflictDoUpdate({ target: [runFeedback.userId, runFeedback.runId], set: { vote: f.vote, reason } });
}

/** The caller's vote on one run (zero or one row). No user filter here: RLS keeps other users' rows out. */
export const listRunFeedback = (tx: Tx, runId: string) =>
  tx.select({ vote: runFeedback.vote, reason: runFeedback.reason }).from(runFeedback).where(eq(runFeedback.runId, runId));

// ── Panel feature 2: 👍 / 👎 on an agent message (0043 message_feedback) ─────────────────────────────────────────

/** A reaction could not be kept: the message is not the caller's agent message (RLS hides other users' rows). */
export class ReactionError extends Error {}

export type SavedReaction = {
  id: string; chatId: string; vote: "up" | "down";
  /** The vote before this press (null: none). A 👎 asks its question only when it is new. */
  before: "up" | "down" | null;
  /** The message's words (its card's markdown), for the question's short quote. */
  markdown: string;
};

/**
 * Keeps the caller's 👍 / 👎 on one agent message (one row per user and message; a new press replaces the vote; a 👍
 * clears the note and the open question). The place (chat, author, the chat's agent, run, step) is read from the stored
 * message under RLS, never taken from the client. Throws ReactionError for a user message or a message not found.
 */
export async function saveMessageReaction(tx: Tx, userId: string, input: unknown): Promise<SavedReaction> {
  const r = zMessageReaction.parse(input);
  const [m] = await tx.select({ chatId: messages.chatId, role: messages.role, card: messages.card, agentId: chats.agentId })
    .from(messages).leftJoin(chats, eq(chats.id, messages.chatId)).where(eq(messages.id, r.messageId)).limit(1);
  if (!m || m.role !== "assistant") throw new ReactionError("Only an agent message takes a reaction.");
  const card = (m.card ?? {}) as { by?: unknown; data?: { markdown?: unknown } };
  const author = (FEEDBACK_AUTHORS as readonly unknown[]).includes(card.by) ? (card.by as FeedbackAuthor) : "code";
  const place = feedbackPlace(card.data);
  const [old] = await tx.select({ vote: messageFeedback.vote }).from(messageFeedback)
    .where(and(eq(messageFeedback.userId, userId), eq(messageFeedback.messageId, r.messageId))).limit(1);
  const reset = r.vote === "up" || old?.vote !== "down" ? { note: null, notedAt: null, askId: null } : {};
  const [row] = await tx.insert(messageFeedback).values({
    userId, chatId: m.chatId, messageId: r.messageId, author, agentId: m.agentId ?? null, runId: place.runId, stepId: place.stepId, vote: r.vote,
  }).onConflictDoUpdate({ target: [messageFeedback.userId, messageFeedback.messageId], set: { vote: r.vote, ...reset } })
    .returning({ id: messageFeedback.id });
  const markdown = typeof card.data?.markdown === "string" ? card.data.markdown : "";
  return { id: row!.id, chatId: m.chatId, vote: r.vote, before: old?.vote ?? null, markdown };
}

/** The 👎 question was posted as message `askId`: the next answer of the chat goes to this row. */
export async function setFeedbackAsk(tx: Tx, id: string, askId: string): Promise<void> {
  await tx.update(messageFeedback).set({ askId }).where(and(eq(messageFeedback.id, id), eq(messageFeedback.vote, "down")));
}

/**
 * The 👎 row whose question is the chat's newest message and has no note yet (the user's next words answer it), or null.
 * Only the newest message counts: once anything else was said, the question is over.
 */
export async function openFeedbackAsk(tx: Tx, chatId: string): Promise<{ id: string } | null> {
  const [last] = await tx.select({ id: messages.id }).from(messages).where(eq(messages.chatId, chatId))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(1);
  if (!last) return null;
  const [row] = await tx.select({ id: messageFeedback.id }).from(messageFeedback)
    .where(and(eq(messageFeedback.askId, last.id), eq(messageFeedback.vote, "down"), isNull(messageFeedback.note))).limit(1);
  return row ?? null;
}

/** Keeps the user's note on an open 👎 row (once). false: no open row (answered, or changed to 👍). */
export async function saveFeedbackNote(tx: Tx, id: string, note: unknown): Promise<boolean> {
  const n = zFeedbackNote.parse(note);
  const done = await tx.update(messageFeedback).set({ note: n, notedAt: new Date() })
    .where(and(eq(messageFeedback.id, id), eq(messageFeedback.vote, "down"), isNull(messageFeedback.note)))
    .returning({ id: messageFeedback.id });
  return done.length === 1;
}

/** The caller's reactions in one chat (message id and vote), to draw the pressed state. RLS: own rows only. */
export const chatReactions = (tx: Tx, chatId: string) =>
  tx.select({ messageId: messageFeedback.messageId, vote: messageFeedback.vote }).from(messageFeedback).where(eq(messageFeedback.chatId, chatId));
