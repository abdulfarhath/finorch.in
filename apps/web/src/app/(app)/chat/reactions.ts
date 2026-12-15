"use server";

/**
 * Panel feature 2: the one server side of 👍 / 👎 on an agent message (lib/message-feedback.ts has the flow). A
 * reaction is never an approval: this action reaches no controller, run, gate or extension; it writes the reaction,
 * and for a new 👎 one question card by code (no model call).
 */
import { ReactionError, saveMessageReaction, setFeedbackAsk } from "@orchesh/db";
import { REACTION_TERMS } from "@orchesh/shared";
import { ZodError } from "zod";
import { appendCard } from "@/lib/orchestrator-chat";
import { react } from "@/lib/message-feedback";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export type ReactResult = { ok: true; vote: "up" | "down"; asked: boolean } | { ok: false; error: string };

export async function reactToMessage(input: unknown): Promise<ReactResult> {
  try {
    const out = await withRequestUser((tx, user) => react(input, {
      save: (r) => saveMessageReaction(tx, user.id, r),
      post: (chatId, card, id) => appendCard(tx, user.id, "assistant", card, { chatId, by: "code", id }),
      setAsk: (rowId, askId) => setFeedbackAsk(tx, rowId, askId),
    }));
    revalidate("/");
    return { ok: true, vote: out.vote, asked: out.asked };
  } catch (e) {
    if (e instanceof ReactionError || e instanceof ZodError) return { ok: false, error: REACTION_TERMS.failed };
    throw e;
  }
}
