/**
 * CORE2-2 (SPEC-5 §6.3 + §6.4 + A7, A8; DECISIONS_LOG D-core2-2a): state x intent -> action. ONE hand-written table,
 * typed so that a missing cell is a compile error (`satisfies Record<StateKey, Record<IntentName, …>>`). null = not
 * allowed: the intent is not in the brain's list and no button shows for it. Pure: no DB, no React, no model.
 *
 * `decide` is total: a disallowed intent gives `not_allowed` with the allowed list (one honest reply, no effect).
 */
import type { RunMode } from "@orchesh/shared";
import { INTENT_NAMES, type Intent, type IntentName } from "./intent";
import { MODE_KEYS, STATE_KEYS, stateKey, type ControllerState, type StateKey } from "./state";

export const ACTION_KINDS = [
  "start", "new_chat", "park_and_start",
  "check_step", "check_wait", "redo_step", "refill_login", "reask", "start_again",
  "steer", "keep_hint", "hint_retry",
  "stop", "pause", "resume", "resume_check", "resume_retry",
  "approve_click", "confirm_review", "decline", "answer",
  "say", "summary", "run_again", "heal", "repair_note", "keep_rule", "save_skill",
  "end_recording", "record_again", "step_by_you", "show_copy_card",
] as const;
export type ActionKind = (typeof ACTION_KINDS)[number];

type Cell = ActionKind | null;
/** One row: every intent column must be there (a missing cell is a compile error). */
export type TableRow = Record<IntentName, Cell>;

const _ = null;

/**
 * The table (replay and training; demo / prepare change four columns on active rows, MODE_CELLS). Columns in the
 * order of INTENT_NAMES. Notes per row:
 * - idle: retry_step = run the chat's skill again (V-4); only when the chat owns a skill (CORE2-5), see `cellOf`.
 *   idle / done / failed: no side_task (A7: nothing to park and come back to; the order is a new_order).
 * - starting: a new order or a side task goes to a new chat (an unstarted run is not parked, §6.3 STARTING).
 * - running: A7: new_order = a new chat, side_task = park this run at the step boundary and do it here.
 * - wait:login / wait:code / wait:manual: words never end the user's step (R4): steer keeps the hint, the wait stays.
 * - wait:stuck: the AI could not do a step (D-119): words are a hint and it tries again.
 * - wait:approve: D-cc2: approve = the extension clicks the saved control; decline = no click (+ the words steer).
 * - wait:review: the learning field review with no gate yet: approve = the values are right (confirmFieldReview; the
 *   "Click Send?" card comes next, nothing is clicked here), decline = no + what to change; "I pressed Send" = D-152.
 * - parked: confirm_done / retry_step resume first, then check / redo the step (§6.3 PAUSED). A new order or side
 *   task parks the paused run first, so "Back to …?" comes at the end (an already parked side task: `cellOf`).
 * - done (REVIEW): answer = the name for [Save]; confirm_done = the summary, never "Run not found".
 * - failed (ENDED: failed or stopped): retry_step = retry with the run's own values (V-4).
 */
export const TABLE = {
  "idle":         { answer: _, steer: _, confirm_done: _, retry_step: "run_again", approve: _, decline: _, new_order: "start", side_task: _, stop: _, pause: _, resume: _, rule: "keep_rule", save: _, question: "say" },
  "starting":     { answer: "answer", steer: "keep_hint", confirm_done: _, retry_step: "start_again", approve: _, decline: _, new_order: "new_chat", side_task: "new_chat", stop: "stop", pause: _, resume: _, rule: "keep_rule", save: _, question: "say" },
  "running":      { answer: _, steer: "steer", confirm_done: "check_step", retry_step: "redo_step", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:answer":  { answer: "answer", steer: "keep_hint", confirm_done: "check_wait", retry_step: "reask", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:login":   { answer: _, steer: "keep_hint", confirm_done: "check_wait", retry_step: "refill_login", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:code":    { answer: _, steer: "keep_hint", confirm_done: "check_wait", retry_step: "reask", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:manual":  { answer: _, steer: "keep_hint", confirm_done: "check_wait", retry_step: "reask", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:stuck":   { answer: _, steer: "hint_retry", confirm_done: "check_wait", retry_step: "redo_step", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:approve": { answer: _, steer: "keep_hint", confirm_done: "check_wait", retry_step: "redo_step", approve: "approve_click", decline: "decline", new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "wait:review":  { answer: _, steer: "keep_hint", confirm_done: "check_wait", retry_step: "redo_step", approve: "confirm_review", decline: "decline", new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "needs_repair": { answer: _, steer: "hint_retry", confirm_done: "repair_note", retry_step: "heal", approve: _, decline: _, new_order: "new_chat", side_task: "park_and_start", stop: "stop", pause: "pause", resume: _, rule: "keep_rule", save: _, question: "say" },
  "parked":       { answer: _, steer: "keep_hint", confirm_done: "resume_check", retry_step: "resume_retry", approve: _, decline: _, new_order: "park_and_start", side_task: "park_and_start", stop: "stop", pause: _, resume: "resume", rule: "keep_rule", save: _, question: "say" },
  "done":         { answer: "save_skill", steer: _, confirm_done: "summary", retry_step: "run_again", approve: _, decline: _, new_order: "start", side_task: _, stop: _, pause: _, resume: _, rule: "keep_rule", save: "save_skill", question: "say" },
  "failed":       { answer: _, steer: _, confirm_done: "summary", retry_step: "run_again", approve: _, decline: _, new_order: "start", side_task: _, stop: _, pause: _, resume: _, rule: "keep_rule", save: _, question: "say" },
} as const satisfies Record<StateKey, TableRow>;

/** SPEC-5 §6.4: on MODE_KEYS rows, demo (the user shows, FINORCH records) and prepare (copy buttons) change 4 columns. */
type ModeColumn = "confirm_done" | "retry_step" | "approve" | "decline";
export const MODE_CELLS = {
  demo: { confirm_done: "end_recording", retry_step: "record_again", approve: _, decline: _ },
  prepare: { confirm_done: "step_by_you", retry_step: "show_copy_card", approve: _, decline: _ },
} as const satisfies Record<Exclude<RunMode, "training" | "replay">, Record<ModeColumn, Cell>>;

const isModeColumn = (i: IntentName): i is ModeColumn => i === "confirm_done" || i === "retry_step" || i === "approve" || i === "decline";

/** The action kind of one cell for this state, with the mode differences and the two state flags applied. */
export function cellOf(s: ControllerState, intent: IntentName): Cell {
  const key = stateKey(s);
  let cell: Cell = TABLE[key][intent];
  if ((s.mode === "demo" || s.mode === "prepare") && MODE_KEYS.has(key) && isModeColumn(intent)) cell = MODE_CELLS[s.mode][intent];
  // No skill in the chat: nothing to run again (§6.3 NO_RUN).
  if (key === "idle" && intent === "retry_step" && !s.chatSkill) return null;
  // The chat's run is parked for a side task already (its side task ended): nothing more to park, just start.
  if (cell === "park_and_start" && key === "parked" && s.parkKind === "side_task") return "start";
  // One parked run per chat (J7): with one parked already, a side task starts in a new chat (never blocks, RN-4).
  if (cell === "park_and_start" && s.parkedRunId) return "new_chat";
  return cell;
}

/** The intents the brain may pick (its tool enum) and the buttons that may show, in INTENT_NAMES order. */
export function allowedIntents(s: ControllerState): IntentName[] {
  return INTENT_NAMES.filter((i) => cellOf(s, i) !== null);
}

export type Action =
  | { kind: ActionKind; intent: Intent }
  | { kind: "not_allowed"; intent: Intent; allowed: IntentName[] };

/** state x intent -> action. Total: a disallowed intent is `not_allowed` (no effect runs). */
export function decide(s: ControllerState, intent: Intent): Action {
  const kind = cellOf(s, intent.intent);
  return kind ? { kind, intent } : { kind: "not_allowed", intent, allowed: allowedIntents(s) };
}

/** Every row key (tests walk the whole table). */
export { MODE_KEYS, STATE_KEYS };
