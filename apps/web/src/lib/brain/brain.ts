/**
 * M10 I1 + I2 + CORE2-2: the chat's brain (DECISIONS_LOG D-brain1, D-core2-2b). ONE small-model turn per user message:
 * it reads the value-blind context (context.ts) and the controller's state and allowed intents (<controller>), answers
 * in its own words, picks ONE intent and calls 0..2 card tools (tools.ts). It decides nothing: the controller
 * (lib/controller/handle.ts) checks the intent against its table and acts. A value typed in plain chat is saved and
 * masked (I4) so the brain sees its NAME only. No word list.
 *
 * `brainTurn` takes every DB action as `TurnDeps` (app/(app)/chat/actions.ts gives the real ones), so tests run it
 * with a fake model. On an AI error the controller writes one honest line, never a canned refusal.
 */
import { AiError, call, scanPii, type CallCtx } from "@orchesh/ai-proxy";
import { cleanChips, zAiPurpose } from "@orchesh/shared";
import { modelOpt } from "../ai/models";
import { hintHasSecret } from "../engine/hints";
import type { IntentName } from "../controller/intent";
import { asksForSecret, brainVars, endPageLine, noUnknownWhy, readLine, runIsOpen, SECRET_IN_CHAT, SECRET_NOT_KEPT, typedValues, type BrainFacts, type IsValue } from "./context";
import { brainTool, brainToolFor, runBrainTools, safeSteps, stepsMarkdown, zBrainOut, type BrainCall, type BrainHands, type BrainOut, type ToolResult } from "./tools";

/** One model turn: the prompt's vars and the allowed intents in, the checked `brain_reply` out (+ tokens for `tok`). */
export type Think = (vars: Record<string, string>, allowed?: readonly IntentName[]) => Promise<{ out: BrainOut; tok: number }>;

/** Feature flag (D-brain1 undo): ORCHESH_BRAIN=0 keeps the code-only chat path. Default on. */
export const brainOn = () => process.env.ORCHESH_BRAIN !== "0";

/** The honest lines when the model gives no answer (no key, cap, network). */
export const THINK_FAILED = "I could not think about that just now. Your run keeps going.";
export const THINK_FAILED_START = "I could not think about that just now, so I start your task as you wrote it.";

export { SECRET_IN_CHAT, SECRET_NOT_KEPT };
const SECRET_FOR_BRAIN = "(the user typed something that looked like a password or a code; it was not kept and you cannot see it)";

/**
 * The real model: prompts/system/brain.md, purpose `chat` (MODEL_SMALL by the prompt's class), forced tool, one
 * ai_usage row per request (call.ts). D-rev10: the caller puts the open run's `runId` (and its cap) in ctx, so the
 * run's token cap counts brain calls too.
 */
export function modelThink(ctx: CallCtx): Think {
  return async (vars, allowed) => {
    const tool = allowed ? brainToolFor(allowed) : brainTool;
    const { output, usage } = await call({ purpose: zAiPurpose.enum.chat, prompt: "brain", vars, schema: zBrainOut, tool, ...modelOpt("brain") }, ctx);
    return { out: output, tok: usage.input + usage.output + usage.cacheRead + usage.cacheWrite };
  };
}

export interface TurnDeps {
  /**
   * The brain's context, read BEFORE this message is stored. `first`: the chat has no task yet (order mark).
   * `filled`: value NAMES the session already holds (a typed value never replaces one without claim words).
   */
  facts(): Promise<{ facts: BrainFacts; isValue?: IsValue; first: boolean; filled?: ReadonlySet<string> }>;
  /**
   * I4: keep typed values in the session vault (the missing_data path). Returns the names really saved (`filled`).
   * D-order7: `runOnly` = the order named the field right before the value: the open run's, else waiting in this chat for
   * the run this order starts; never the profile.
   */
  saveValues(found: { name: string; value: string; label: string; runOnly?: true }[]): Promise<string[]>;
  appendUser(text: string, o: { order: boolean }): Promise<void>;
  think: Think;
  /** CORE3 A3: the AiError code of a failed call, so the controller can say the reason in plain words. */
  onThinkFail?(code: string): void;
}

/**
 * The brain's pick for one message. `intent`: unchecked (the controller checks it against zIntent and `allowed`).
 * `reply`: its words with the notes of card tools that could not run. `steps`: the checked plan (a run card checklist).
 */
/**
 * `tools`: the card tools the brain asked for, NOT run here (D-rev22 6): the controller runs them under the chat lock,
 * only when the intent was allowed and its action worked (`replyWithTools`).
 */
export type BrainPick = {
  intent: unknown; reply: string; steps: string[]; tok: number; gave: string[]; vars: Record<string, string>; tools: BrainCall[];
  /** D-rev28: the task the message is about (ROUTE_ACTIONS) and the site it names. */
  action?: string; site?: string;
  /** Panel feature 1: the reply's chips, checked (none that asks for a secret or holds personal data). */
  chips: string[];
};

/** The model's chips, checked by code: limits and the stop list (cleanChips), no secret ask, no personal data. */
const safeChips = (raw: readonly string[] | undefined) => cleanChips((raw ?? []).filter((c) => !asksForSecret(c) && !hintHasSecret(c) && scanPii([c]).length === 0));

/** D-rev22 (6): run the brain's card tools (checked as before) and add the notes of refused ones to the reply. */
export async function replyWithTools(reply: string, calls: readonly BrainCall[], hands: BrainHands): Promise<string> {
  return withNotes(reply, await runBrainTools(calls, hands));
}

/** The model's texts the user would read (reply, a value ask's label, a choice) ask for a secret in the chat. */
const outAsksForSecret = (out: BrainOut) =>
  asksForSecret(out.reply) || out.tools.some((t) => (t.name === "ask_value" && asksForSecret(`${t.label ?? ""}. ${t.why ?? ""}`))
    || (t.name === "ask_choice" && asksForSecret([t.question ?? "", ...(t.options ?? [])].join(". "))));

/** Reply text + the notes of tools that could not run (one card). */
const withNotes = (reply: string, results: readonly ToolResult[]) =>
  [reply, ...results.filter((r) => !r.ok && r.note).map((r) => r.note!)].join(" ").slice(0, 1200);

/** The model's plan as a numbered list under its reply (code-drawn, checked like the reply). */
const planOf = (out: BrainOut) => stepsMarkdown(out.steps, asksForSecret);

/** The intents that start a task: the plan goes on the run card, not in the reply. */
const STARTS = new Set(["new_order", "side_task"]);

/**
 * One user chat message (after the controller's R2 secret guard). Values typed in plain chat are saved and masked
 * (I4), a secret shape is not kept, the message is stored, the brain answers ONCE with one intent from `allowed`
 * and its card tools run. The first message of a chat is its order: `order` = the user's own (masked) words.
 * null: no usable answer (AI error, or a reply that asks for a secret in the chat, D-rev10).
 */
export async function brainTurn(raw: string, deps: TurnDeps, view: { controller: string; allowed: readonly IntentName[] }): Promise<BrainPick | null> {
  const { facts, isValue, first, filled } = await deps.facts();
  const asked = new Set(facts.run?.waitingFor?.kind === "value" ? facts.run.waitingFor.items.map((i) => i.name) : []);
  // D-order8: an order's one email is its run's only while no run is open (a message mid-run never replaces the run's email).
  const tv = typedValues(raw.trim(), { asked, ...(filled ? { filled } : {}), runOpen: runIsOpen(facts.run) });
  const secret = hintHasSecret(tv.render([]).forBrain.replace(/\[session\.[a-z0-9_]+\]/g, " "));
  // D-rev10 (review bug 2): only claimed / asked values are saved; the texts are built from what the vault took.
  const gave = !secret && tv.found.length ? await deps.saveValues(tv.found) : [];
  const typed = tv.render(gave);
  await deps.appendUser(secret ? SECRET_NOT_KEPT : typed.forChat, { order: first });
  const message = secret ? SECRET_FOR_BRAIN : typed.forBrain;
  const vars = { ...brainVars({ ...facts, gave }, message, isValue), controller: view.controller };

  let thought: { out: BrainOut; tok: number } | null = null;
  let noCredit = false;
  try {
    thought = await deps.think(vars, view.allowed);
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
    noCredit = e.code === "no_credit";
    deps.onThinkFail?.(e.code);
  }
  // D-rev10 (review bug 5): a reply that asks for a password / OTP / PIN / code in the chat is dropped with its tools.
  if (thought && outAsksForSecret(thought.out)) thought = null;
  if (!thought) {
    // No answer from the model: a first order still starts with the user's own words (today's path), so the user is not stuck.
    // D-r15 (live run 14): not when the AI account has no credit: every later call fails the same way (the router's two
    // calls showed "[UNKNOWN] ... Try again later"); the one plain no-credit line is the answer (CONTROL_TERMS.thinkFailed).
    if (first && !secret && !noCredit && view.allowed.includes("new_order")) return { intent: { intent: "new_order", order: message }, reply: THINK_FAILED_START, steps: [], tok: 0, gave, vars, tools: [], chips: [] };
    return null;
  }
  const { out, tok } = thought;
  let intent: unknown = out.intent ?? { intent: "question" };
  // The first message of a chat is its order: the user's own (masked) words, as today's first order did.
  if (first && !secret && STARTS.has(String((intent as { intent?: unknown }).intent))) intent = { ...(intent as object), order: message };
  const starts = STARTS.has(String((intent as { intent?: unknown }).intent));
  // Owner 6 Dec 2026: a plan that starts a task is shown ON the run card as a live checklist; else a numbered list.
  const steps = starts ? safeSteps(out.steps, asksForSecret) : [];
  const said = noUnknownWhy(out.reply); // live run 13: never "I do not know why"
  const reply = steps.length ? said : said + planOf(out);
  return {
    intent, reply, steps, tok, gave, vars, tools: out.tools.filter((t) => t.name !== "none"), chips: safeChips(out.chips),
    ...(out.task_action ? { action: out.task_action } : {}), ...(out.site?.trim() ? { site: out.site.trim() } : {}),
  };
}

/** A run event: nothing to decide, words only. */
const EVENT_CONTROLLER = "A run event, no user message: pick question.";

/**
 * I8: one sentence for a run event (stuck, needs a value, hand-off, done, failed). No tools run from an event (the
 * card below already has its buttons). null: the model gave no answer, or its sentence asked for a password / code in
 * the chat (D-rev10): the card alone says what to do.
 */
export async function brainSentence(facts: BrainFacts, isValue: IsValue | undefined, think: Think): Promise<{ text: string; tok: number; vars: Record<string, string> } | null> {
  const vars = { ...brainVars(facts, "", isValue), controller: EVENT_CONTROLLER };
  try {
    const { out, tok } = await think(vars, ["question"]);
    if (asksForSecret(out.reply)) return null; // D-rev10: dropped, the card alone says what to do
    // Live run 7: a done sentence that does not name the page the run ended on gets code's one line naming it.
    const page = facts.event === "done" ? endPageLine(facts.run, out.reply, isValue, facts.goal) : null;
    // Live run 10: a done run that read facts (extract cards) lists them on code's own line; the model never sees the values.
    const read = facts.event === "done" ? readLine(facts.run, out.reply) : null;
    // Live run 13: never "I do not know why" (noUnknownWhy): code's plain line instead.
    return { text: noUnknownWhy(out.reply).slice(0, 400) + (page ? ` ${page}` : "") + (read ? `\n\n${read}` : "") + planOf(out), tok, vars };
  } catch (e) {
    if (e instanceof AiError) return null;
    throw e;
  }
}
