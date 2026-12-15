/**
 * Panel feature 2 (owner spec, 15 Dec 2026): 👍 / 👎 on an agent message, and the note the user gives after a 👎.
 * 👍 = seen: only the reaction is kept (no reply). 👎 = the agent asks ONE short question that names the message
 * (REACTION_TERMS.ask); the user's next answer is kept as a note (agent, message, step) for team review and evals.
 * A reaction is NEVER an approval: it reaches no run, no gate and no controller intent.
 *
 * Pure: zod schemas and small helpers, shared by the db store, the app and the tests.
 */
import { z } from "zod";
import { zFeedbackVote } from "./gen/enums.zod.ts";

export const FEEDBACK_NOTE_MAX = 500;
export const FEEDBACK_QUOTE_MAX = 40;

/** The press of 👍 / 👎: the message id and the vote. Ids and codes only (the server reads the rest under RLS). */
export const zMessageReaction = z.strictObject({ messageId: z.uuid(), vote: zFeedbackVote });
export type MessageReaction = z.infer<typeof zMessageReaction>;

/** The user's note after a 👎: their own words, 1-500 chars (personal data is refused by the app before it is kept). */
export const zFeedbackNote = z.string().trim().min(1).max(FEEDBACK_NOTE_MAX);

/** Who wrote the message (the stored card's `by`): the model, code, or the router. */
export const FEEDBACK_AUTHORS = ["ai", "code", "router"] as const;
export type FeedbackAuthor = (typeof FEEDBACK_AUTHORS)[number];

/**
 * The short quote that names a message in the 👎 question: its first line as plain words (markdown marks, value names
 * and quotes dropped), cut to 40 chars with "…". "" when the message has no words (a card with buttons only).
 */
export function feedbackQuote(markdown: string): string {
  const line = markdown
    .split("\n")
    .map((l) => l.replace(/^\s*(?:[-*+#>|]+|\d+[.)])\s*/, "").trim())
    .find((l) => l.length > 0) ?? "";
  const plain = line
    .replace(/\[?\b(?:session|file)\.[a-z0-9_]+\]?/gi, " ")
    .replace(/[*_`"“”]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= FEEDBACK_QUOTE_MAX) return plain;
  // Cut at a word end when one is near (a half word reads badly), else at the limit.
  const head = plain.slice(0, FEEDBACK_QUOTE_MAX - 1);
  const space = head.lastIndexOf(" ");
  return `${(space >= FEEDBACK_QUOTE_MAX / 2 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** The run and step a message is about, read from its card data (no step: null). Ids only, never a value. */
export function feedbackPlace(data: unknown): { runId: string | null; stepId: string | null } {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const facts = (d.facts && typeof d.facts === "object" ? d.facts : {}) as Record<string, unknown>;
  const runs = [d.runId, (d.doneAsk as { runId?: unknown } | undefined)?.runId, (d.pageLoad as { runId?: unknown } | undefined)?.runId];
  const runId = runs.find((r): r is string => typeof r === "string" && z.uuid().safeParse(r).success) ?? null;
  const step = (d.doneAsk as { stepId?: unknown } | undefined)?.stepId ?? d.stepId ?? d.stepNo ?? facts.stepNo;
  const stepId = typeof step === "string" && step.length > 0 && step.length <= 64 ? step
    : typeof step === "number" && Number.isInteger(step) && step > 0 ? `step-${step}` : null;
  return { runId, stepId };
}
