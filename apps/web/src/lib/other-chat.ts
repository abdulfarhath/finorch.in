/**
 * M6 E4 (FIX_DECISIONS_TAKEN D-chat1): one open run at a time per user (one browser tab). A first or next order in a
 * chat while a run of ANOTHER chat of this user is open gets ONE small card in THIS chat: "Your other chat is still
 * working: <name>." with [go to it] (opens that chat) and [stop it] (stops only that run, then starts this order here).
 * The other chat is never written to: no message goes there, and its run goes on until the user stops it.
 *
 * PRIVACY: the caller shows this card only for an order that passed the PII + secret scan (the order words are on the
 * button, as they are in the user's own bubble). The run name is runName (the run's goal or its number).
 */
import type { TemplateCardValue } from "../components/templates/parse";

export const OTHER_CHAT_GO = "go to it";
export const OTHER_CHAT_STOP = "stop it";

export type OtherRun = { runId: string; chatId: string | null; name: string };

/** M9 H4: the busy words' start; the used card (chat/groups.ts quietLine) says the same name in the past tense. */
export const OTHER_CHAT_BUSY = "Your other chat is still working: ";
export const otherChatWords = (name: string) => `${OTHER_CHAT_BUSY}${name}.`;

/** The busy card: names the other run; [go to it] / [stop it] (renderers/data.tsx). */
export function otherChatCard(o: OtherRun, order: string): TemplateCardValue {
  return {
    t: "text", v: 1,
    data: {
      markdown: otherChatWords(o.name).slice(0, 1200),
      otherChat: { runId: o.runId, ...(o.chatId ? { chatId: o.chatId } : {}), taskText: order.slice(0, 400) },
    },
  };
}

/** Writes one message: the caller's appendCard (chatId, role, card, order mark). */
export type WriteCard = (chatId: string, role: "user" | "assistant", card: TemplateCardValue, order: boolean) => Promise<void>;

/**
 * The reply when another chat works: the user's words, then the busy card, both in `chatId` (this chat) only.
 * `first`: the chat's first order keeps its order mark (Home shows the chat from it).
 */
export async function replyOtherChat(write: WriteCard, chatId: string, o: OtherRun, order: string, opts: { first: boolean }): Promise<string> {
  const words = otherChatWords(o.name);
  await write(chatId, "user", { t: "text", v: 1, data: { markdown: order.slice(0, 1200) } }, opts.first);
  await write(chatId, "assistant", otherChatCard(o, order), false);
  return words;
}
