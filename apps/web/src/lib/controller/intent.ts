/**
 * CORE2-2 (SPEC-5 §6.2 + A7, DECISIONS_LOG D-core2-2a): the closed list of user intents. One intent = what a user
 * message, a card button or a side panel frame means for the chat's run. The brain picks one from the allowed list
 * (table.ts allowedIntents); buttons and the panel name one directly. Code never reads the user's words to pick it.
 *
 * Pure: zod only. No DB, no React, no model. Args hold words and names only, never a real value (R2): a value the
 * user types stays in the raw message and goes to the vault path, not into an intent.
 */
import { z } from "zod";
import { REPEAT_MAX } from "../engine/extend-types";

export const INTENT_NAMES = [
  "answer", "steer", "confirm_done", "retry_step", "approve", "decline", "new_order", "side_task",
  "stop", "pause", "resume", "rule", "save", "question",
] as const;
export type IntentName = (typeof INTENT_NAMES)[number];

const words = (max: number) => z.string().trim().min(1).max(max);
const gateId = z.string().min(1).max(64);

/** One intent with its args (SPEC-5 §6.2). A7: `new_order` = a new chat, `side_task` ("first do …") = park this run. */
export const zIntent = z.discriminatedUnion("intent", [
  /** A reply to the open question: a value (kept from the raw words by code), a choice (`option`, 1-based), a rule card. */
  z.object({ intent: z.literal("answer"), option: z.number().int().min(1).max(10).optional() }),
  /** Guidance for the run ("search for chinnu first"). */
  z.object({
    intent: z.literal("steer"), hint: words(200),
    /** EXT: "stop after 5": how many times the run's loop goes on (a whole number 1..REPEAT_MAX; the brain's other numbers are dropped, brain-context.ts). */
    repeat_count: z.number().int().min(1).max(REPEAT_MAX).optional(),
  }),
  /** "its done", "ok sorted", "I pressed Send", the card's main button, the panel's continue. */
  z.object({ intent: z.literal("confirm_done") }),
  /** "type it again", "try again". `step`: 1-based step number, when the user named one. */
  z.object({ intent: z.literal("retry_step"), step: z.number().int().min(1).max(500).optional() }),
  /**
   * "yes", "send it" on the approve card (D-cc2). `gateId`: the card's gate; a [Yes] button always carries it and an
   * old card (another gate) is refused. Words have none: they mean the card open now.
   */
  z.object({
    intent: z.literal("approve"), gateId: gateId.optional(),
    /** EXT (D-cc2, 7 Dec): the card's [Yes, N]: one Yes for the N sends of the run's loop. A flag only; the count is the run's own. */
    cover: z.boolean().optional(),
    /** Panel spec 3: the page the approval card was made for (a press on another page is refused). Buttons only. */
    pageSig: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  }),
  /** "no", "no, change the message to hello": `instead` = the words of what to do instead. `gateId` as for approve. */
  z.object({ intent: z.literal("decline"), instead: words(200).optional(), gateId: gateId.optional() }),
  /** A new, unrelated order (A7: a new chat while a run is open here). */
  z.object({ intent: z.literal("new_order"), order: words(400) }),
  /** "first check my email", "meanwhile …" (A7: park this run, do the order here, then "Back to …?"). */
  z.object({ intent: z.literal("side_task"), order: words(400) }),
  z.object({ intent: z.literal("stop") }),
  z.object({ intent: z.literal("pause") }),
  z.object({ intent: z.literal("resume") }),
  /** "always search before you open a chat" (R5 / M5 D3: a rule card; keepRule checks it). */
  z.object({ intent: z.literal("rule"), rule: words(300) }),
  /** "save it as message chinnu". */
  z.object({ intent: z.literal("save"), name: words(80).optional() }),
  /** "what are you doing?": words only, no state change. */
  z.object({ intent: z.literal("question") }),
]);
export type Intent = z.infer<typeof zIntent>;

/** Compile-time check: the zod union and INTENT_NAMES name the same intents. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameNames: Same<Intent["intent"], IntentName> = true;
void sameNames;

/** An intent that needs no args, by name (buttons and panel frames). */
export type BareIntentName = Exclude<IntentName, "steer" | "new_order" | "side_task" | "rule">;
export const bare = (intent: BareIntentName): Intent => ({ intent }) as Intent;
