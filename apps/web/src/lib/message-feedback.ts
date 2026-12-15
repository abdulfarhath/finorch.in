/**
 * Panel feature 2 (owner spec, 15 Dec 2026): 👍 / 👎 on an agent message.
 * - 👍 = seen: the reaction is kept, nothing else (no reply).
 * - 👎 = one short question that names the message ("What should I change about "<quote>"?"), posted by code (no model
 *   call). The user's next words answer it and are kept as the note (agent, message, step) for team review and evals.
 * A reaction is NEVER an approval: this file reaches no controller intent, no run, no gate and no extension.
 *
 * Pure flows: every DB write comes in as deps (app/(app)/chat/reactions.ts and actions.ts give the real ones), so the
 * tests run them with fakes.
 */
import { randomUUID } from "node:crypto";
import { scanPii } from "@orchesh/ai-proxy";
import { FEEDBACK_NOTE_MAX, REACTION_TERMS, feedbackQuote, zFeedbackNote, zMessageReaction, type MessageReaction } from "@orchesh/shared";
import type { TemplateCardValue } from "../components/templates/parse";
import { hintHasSecret } from "./engine/hints";

export type SavedReaction = { id: string; chatId: string; vote: "up" | "down"; before: "up" | "down" | null; markdown: string };

export interface ReactDeps {
  /** packages/db saveMessageReaction (RLS; the place is read from the stored message). */
  save(r: MessageReaction): Promise<SavedReaction>;
  /** Posts an agent card in the chat with this message id (appendCard, by "code"). */
  post(chatId: string, card: TemplateCardValue, id: string): Promise<void>;
  /** packages/db setFeedbackAsk. */
  setAsk(rowId: string, askId: string): Promise<void>;
}

/** The one question after a 👎, naming the message by its first words. */
export function askCard(messageId: string, markdown: string): TemplateCardValue {
  const quote = feedbackQuote(markdown);
  return { t: "text", v: 1, data: { markdown: quote ? REACTION_TERMS.ask(quote) : REACTION_TERMS.askThis, feedbackAsk: { messageId } } };
}

/** A press of 👍 / 👎. `asked`: a new 👎 posted its question. Throws on a bad payload (zod) or a message not found. */
export async function react(input: unknown, deps: ReactDeps): Promise<{ vote: "up" | "down"; asked: boolean; chatId: string }> {
  const r = zMessageReaction.parse(input);
  const saved = await deps.save(r);
  if (saved.vote !== "down" || saved.before === "down") return { vote: saved.vote, asked: false, chatId: saved.chatId };
  const askId = randomUUID();
  await deps.post(saved.chatId, askCard(r.messageId, saved.markdown), askId);
  await deps.setAsk(saved.id, askId);
  return { vote: saved.vote, asked: true, chatId: saved.chatId };
}

export interface NoteDeps {
  /** packages/db openFeedbackAsk: the 👎 row whose question is the chat's newest message, or null. */
  open(): Promise<{ id: string } | null>;
  /** packages/db saveFeedbackNote. */
  save(rowId: string, note: string): Promise<boolean>;
  /** Stores the user's message (their words, or a line saying they were not kept). */
  appendUser(text: string): Promise<void>;
  /** Posts the agent's short reply with this message id. */
  reply(text: string, id: string): Promise<void>;
  /** packages/db setFeedbackAsk: the question stays open on a new message (after "not kept"). */
  setAsk(rowId: string, askId: string): Promise<void>;
}

/** Personal data or a secret shape: a note like that is never kept (R2: it would sit in the table for review). */
const unsafe = (s: string) => scanPii([s]).length > 0 || hintHasSecret(s);

/**
 * The user's words right after a 👎 question: kept as the note, answered with one short line, and NOT passed on as an
 * order or an answer to a run (so they never move a run or approve a step). null: no 👎 question is open; the words go
 * on as usual.
 */
export async function takeFeedbackNote(text: string, deps: NoteDeps): Promise<string | null> {
  const open = await deps.open();
  if (!open) return null;
  const note = zFeedbackNote.safeParse(text.trim().slice(0, FEEDBACK_NOTE_MAX));
  if (!note.success || unsafe(note.data)) {
    // Not kept: the words are not stored either; the question stays open for the user's next try.
    await deps.appendUser(REACTION_TERMS.notKeptMark);
    const id = randomUUID();
    await deps.reply(REACTION_TERMS.notKept, id);
    await deps.setAsk(open.id, id);
    return REACTION_TERMS.notKept;
  }
  if (!(await deps.save(open.id, note.data))) return null;
  await deps.appendUser(note.data);
  await deps.reply(REACTION_TERMS.saved, randomUUID());
  return REACTION_TERMS.saved;
}
