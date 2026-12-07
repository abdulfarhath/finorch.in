/**
 * CORE2-2 (SPEC-5 §6, D-core2-2a): what the brain gets from the controller: the state in words and the allowed
 * intents, and the tool property whose `intent` enum IS the allowed list, so the brain cannot pick or promise a
 * disallowed action. `controllerText` fills the `<controller>` slot of prompts/system/brain.md; `intentProperty` is
 * brain_reply's `intent` (lib/brain/tools.ts brainToolFor).
 *
 * Value-blind (R2/R3): state names, mode names, wait kinds and intent names only. No run id, no value, no page text.
 */
import type { CodeTool } from "@orchesh/ai-proxy";
import { z } from "zod";
import { REPEAT_MAX } from "../engine/extend-types";
import { zIntent, type Intent, type IntentName } from "./intent";
import { stateKey, type ControllerState, type StateKey } from "./state";

const STATE_WORDS: Record<StateKey, string> = {
  idle: "No task is open in this chat.",
  starting: "The task is starting (a site question may be open).",
  running: "The task is working now.",
  "wait:answer": "The task waits for an answer from the user (a value, a choice or a site rule).",
  "wait:login": "The task waits at the login: the app filled the user name and password; the user types the captcha and presses Login in the site tab.",
  "wait:code": "The task waits for the user to type a code (OTP or captcha) in the site tab. Never ask for it in the chat.",
  "wait:manual": "The task waits for the user to do one step in the site tab (payment, signing or a setup step).",
  "wait:stuck": "The hands could not do a step; the user can do it in the tab or tell how.",
  "wait:approve": "The task waits for the user's Yes to click Send / Submit. On Yes the app clicks it; on No it does not.",
  "wait:review": "The task waits for the user to check the filled values before the final Send / Submit. Nothing is clicked from here.",
  needs_repair: "A saved skill could not do a step on a changed page; it needs a hint, one more try, or the user's step.",
  parked: "The task is paused (by the user, or for a side task).",
  done: "The task ended; the result card with a name field and Save is open.",
  failed: "The task ended (failed or stopped).",
};

const MODE_WORDS: Record<string, string> = {
  training: "learning it now", replay: "a saved skill runs it", demo: "the user shows the steps, the app records", prepare: "the user does the steps with copy buttons",
};

/** What each intent means, for the model (the list it sees holds the allowed ones only). */
const INTENT_HELP: Record<IntentName, string> = {
  answer: "the message answers the open question (a value, a choice: `option` = its number)",
  steer: "advice or a correction for the task (`hint`: a short instruction, no values)",
  confirm_done: "the user says they did the step or it is done (\"its done\", \"ok sorted\", \"I pressed Send\")",
  retry_step: "do the last step again (\"type it again\", \"try again\")",
  approve: "yes to the click on the approve card (\"yes\", \"send it\", \"go ahead\"); only while the approve card is open",
  decline: "no to the click (`instead`: what to do instead, if said)",
  new_order: "a new task unrelated to this one, or the same task again or many times (\"do it 9 more times\"); `order`: the task in the user's own words, with any number",
  side_task: "a different task to do first, then come back (\"first check my email\"; `order`)",
  stop: "stop the task", pause: "pause the task", resume: "go on with the paused task",
  rule: "a rule for next time (\"always …\", \"never …\"; `rule`: one plain sentence, no values)",
  save: "save the task as a skill (`name`, if said)",
  question: "a question or talk: answer in words, nothing changes",
};

/** D-fixg: the card with buttons that is open in the chat now. The brain may name only this one. */
export const CARD_KINDS = ["approve", "your_turn", "field_review", "question", "extend", "none"] as const;
export type CardKind = (typeof CARD_KINDS)[number];

const CARD_WORDS: Record<CardKind, string> = {
  approve: "approve (the \"Click Send?\" card with [Yes] and [No]).",
  your_turn: "your_turn (the card that says what the user does in the site tab; it has no Yes button).",
  field_review: "field_review (the card to check the filled values; no click comes from it).",
  question: "question (a card that asks for a value, a choice or a site rule).",
  extend: "extend (the card that offers to use the saved skill and learn the extra, or just replay it).",
  none: "none. No card with buttons is open: never say a card or a button is shown.",
};

/** D-fixg: which card is open, from the derived state only (code, not words). A wait names its own card; else an open extend card. */
export function openCardKind(s: ControllerState): CardKind {
  if (s.name === "waiting_user") {
    switch (s.wait) {
      case "approve": return "approve";
      case "review": return "field_review";
      case "answer": return "question";
      default: return "your_turn";
    }
  }
  if (s.name === "needs_repair") return "your_turn";
  return s.extendOpen ? "extend" : "none";
}

/** The `<controller>` block: state, mode, what the task waits for, and the allowed intents with their meaning. */
export function controllerText(s: ControllerState, allowed: readonly IntentName[]): string {
  const key = stateKey(s);
  const lines = [`State: ${key}. ${STATE_WORDS[key]}`, `Card open now: ${CARD_WORDS[openCardKind(s)]}`];
  if (s.mode) lines.push(`Run mode: ${s.mode} (${MODE_WORDS[s.mode] ?? s.mode}).`);
  if (s.parkedRunId) lines.push("Another task of this chat is parked; it goes on when this one ends.");
  lines.push("Pick exactly one intent from this list (nothing else can happen now):");
  for (const i of allowed) lines.push(`- ${i}: ${INTENT_HELP[i]}`);
  return lines.join("\n");
}

const REPLY_MAX = 600;

/** The `intent` property of the brain's tool: its `intent` enum is `allowed` (SPEC-5 §6: the schema IS the allowed list). */
export function intentProperty(allowed: readonly IntentName[]): Record<string, unknown> {
  return {
    type: "object",
    additionalProperties: false,
    required: ["intent"],
    description: "The ONE intent of the user's message, from the allowed list in <controller>.",
    properties: {
      intent: { type: "string", enum: [...allowed] },
      option: { type: "integer", minimum: 1, maximum: 10, description: "answer: the number of the chosen option." },
      hint: { type: "string", maxLength: 200, description: "steer: a short instruction, no values." },
      repeat_count: { type: "integer", minimum: 1, maximum: REPEAT_MAX, description: "steer: only when the user names how many times to repeat (\"stop after 5\"): that number. No number named: leave out." },
      step: { type: "integer", minimum: 1, maximum: 500, description: "retry_step: the step number, if the user named one." },
      instead: { type: "string", maxLength: 200, description: "decline: what to do instead." },
      order: { type: "string", maxLength: 400, description: "new_order / side_task: the task in the user's own words." },
      rule: { type: "string", maxLength: 300, description: "rule: one plain sentence, no values." },
      name: { type: "string", maxLength: 80, description: "save: the skill name." },
    },
  };
}

/** A tool with only the reply and the intent (tests and tools that need no card tool). */
export function intentTool(allowed: readonly IntentName[]): CodeTool {
  return {
    name: "brain_intent",
    description: "Your reply to the user and the ONE intent of their message, from the allowed list.",
    input_schema: {
      type: "object",
      additionalProperties: false,
      required: ["reply", "intent"],
      properties: {
        reply: { type: "string", minLength: 1, maxLength: REPLY_MAX, description: "1-2 short plain sentences. Promise only what the intent does." },
        intent: intentProperty(allowed),
      },
    },
  };
}

/**
 * EXT: an intent's `repeat_count` that is not a whole number 1..REPEAT_MAX is dropped (the steer still goes on as plain words),
 * never a reason to lose the whole answer, and never clamped. Only `steer` may carry one.
 */
export function dropBadCount(raw: unknown): unknown {
  const i = raw as Record<string, unknown> | null | undefined;
  if (!i || typeof i !== "object" || !("repeat_count" in i)) return raw;
  const n = i.repeat_count;
  const { repeat_count: _drop, ...rest } = i;
  return i.intent === "steer" && typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= REPEAT_MAX ? i : rest;
}

const zOut = z.object({ reply: z.string().trim().min(1).max(REPLY_MAX), intent: zIntent });

/** The model's answer, checked: a valid intent from `allowed`, or null (the controller then runs nothing). */
export function parseIntentOut(raw: unknown, allowed: readonly IntentName[]): { intent: Intent; reply: string } | null {
  const p = zOut.safeParse(raw && typeof raw === "object" ? { ...(raw as object), intent: dropBadCount((raw as { intent?: unknown }).intent) } : raw);
  return p.success && allowed.includes(p.data.intent.intent) ? p.data : null;
}
