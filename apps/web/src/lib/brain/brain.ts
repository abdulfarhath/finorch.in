/**
 * M10 I1 + I2: the chat's brain (DECISIONS_LOG D-brain1). ONE small-model turn per user message: it reads the
 * value-blind context (context.ts), answers in its own words and calls 0..2 tools (tools.ts). Before it, code keeps
 * only what must be exact: done words on a waiting step, an answer to an open value / site ask, a "remember …"
 * command; and a value typed in plain chat is saved and masked (I4) so the brain sees its NAME only.
 *
 * `brainChat` takes every DB / run action as `ChatDeps` (app/(app)/chat/actions.ts gives the real ones), so tests run
 * it with a fake model. On an AI error the user gets one honest line, never a canned refusal.
 */
import { AiError, call, type CallCtx } from "@orchesh/ai-proxy";
import { zAiPurpose } from "@orchesh/shared";
import { isDoneWords } from "../done-words";
import { hintHasSecret } from "../engine/hints";
import {
  asksForSecret, brainVars, looksLikeSecretReply, runIsOpen, SECRET_IN_CHAT, SECRET_NOT_KEPT, secretWaitOpen, typedValues, type BrainFacts, type IsValue,
} from "./context";
import { brainTool, runBrainTools, safeSteps, stepsMarkdown, zBrainOut, type BrainButton, type BrainHands, type BrainOut, type ToolResult } from "./tools";

/** One model turn: the prompt's vars in, the checked `brain_reply` out (+ tokens for the card's `tok`). */
export type Think = (vars: Record<string, string>) => Promise<{ out: BrainOut; tok: number }>;

/** Feature flag (D-brain1 undo): ORCHESH_BRAIN=0 keeps the code-only chat path. Default on. */
export const brainOn = () => process.env.ORCHESH_BRAIN !== "0";

/** The honest lines when the model gives no answer (no key, cap, network). */
export const THINK_FAILED = "I could not think about that just now. Your run keeps going.";
export const THINK_FAILED_IDLE = "I could not think about that just now. Please say it again in a moment.";
export const THINK_FAILED_START = "I could not think about that just now, so I start your task as you wrote it.";

export { SECRET_IN_CHAT, SECRET_NOT_KEPT };
const SECRET_FOR_BRAIN = "(the user typed something that looked like a password or a code; it was not kept and you cannot see it)";

/**
 * The real model: prompts/system/brain.md, purpose `chat` (MODEL_SMALL by the prompt's class), forced tool, one
 * ai_usage row per request (call.ts). D-rev10: the caller puts the open run's `runId` (and its cap) in ctx, so the
 * run's token cap counts brain calls too.
 */
export function modelThink(ctx: CallCtx): Think {
  return async (vars) => {
    const { output, usage } = await call({ purpose: zAiPurpose.enum.chat, prompt: "brain", vars, schema: zBrainOut, tool: brainTool }, ctx);
    return { out: output, tok: usage.input + usage.output + usage.cacheRead + usage.cacheWrite };
  };
}

export interface ChatDeps<R> {
  /** Done words while the run waits on a your-turn step = its main button. null: not such a step. */
  done(): Promise<R | null>;
  /** A reply to an open site question or value ask (training ASK, replay MISSING_DATA). null: nothing is open. */
  answer(): Promise<R | null>;
  /** "remember …" / "always …" / "never …": an approved rule (plain code). null: not a rule command. */
  teach(): Promise<R | null>;
  /**
   * The brain's context, read BEFORE this message is stored. `first`: the chat has no task yet (order mark).
   * `filled`: value NAMES the session already holds (a typed value never replaces one without claim words).
   */
  facts(): Promise<{ facts: BrainFacts; isValue?: IsValue; first: boolean; filled?: ReadonlySet<string> }>;
  /** I4: keep typed values in the session vault (the missing_data path). Returns the names really saved (`filled`). */
  saveValues(found: { name: string; value: string; label: string }[]): Promise<string[]>;
  appendUser(text: string, o: { order: boolean }): Promise<void>;
  /** The brain's reply: a text card, role assistant, `by: "ai"`. */
  appendReply(text: string, o: { tok: number; buttons?: BrainButton[]; by: "ai" | "code" }): Promise<void>;
  think: Think;
  hands: BrainHands;
}

type BrainChatResult<R> =
  | { via: "code"; result: R }
  | { via: "brain"; reply: string; tools: ToolResult[]; vars: Record<string, string>; gave: string[]; failed: boolean };

/** Tools that post a card of their own (run card, value box, rule question): the reply goes above it. */
const CARD_TOOLS: ReadonlySet<string> = new Set(["start", "ask_value", "remember", "ask_choice", "use_connector"]);

/** The model's texts the user would read (reply, a rule to keep, a value ask's label, a choice) ask for a secret in the chat. */
const outAsksForSecret = (out: BrainOut) =>
  asksForSecret(out.reply) || out.tools.some((t) => (t.name === "remember" && asksForSecret(t.rule ?? ""))
    || (t.name === "ask_value" && asksForSecret(`${t.label ?? ""}. ${t.why ?? ""}`))
    || (t.name === "ask_choice" && asksForSecret([t.question ?? "", ...(t.options ?? [])].join(". "))));

/** Reply text + the notes of tools that could not run (one card). */
const withNotes = (reply: string, results: readonly ToolResult[]) =>
  [reply, ...results.filter((r) => !r.ok && r.note).map((r) => r.note!)].join(" ").slice(0, 1200);

/** The model's plan as a numbered list under its reply (code-drawn, checked like the reply). */
const planOf = (out: BrainOut) => stepsMarkdown(out.steps, asksForSecret);

/**
 * One user chat message. Code-first (exact): done words, an open ask's answer, a rule command. Then: values typed in
 * plain chat are saved and masked (I4), a secret is not kept, the message is stored, the brain answers ONCE and its
 * tools run. With a tool that posts its own card (`start`, `ask_value`, `remember`) the reply (e.g. the one-line plan)
 * is stored first and the card comes below it; otherwise the tools run first so the reply carries their notes and
 * buttons.
 */
export async function brainChat<R>(raw: string, deps: ChatDeps<R>): Promise<BrainChatResult<R>> {
  if (isDoneWords(raw)) {
    const r = await deps.done();
    if (r) return { via: "code", result: r };
  }
  const answered = await deps.answer();
  if (answered) return { via: "code", result: answered };
  const taught = await deps.teach();
  if (taught) return { via: "code", result: taught };

  const { facts, isValue, first, filled } = await deps.facts();
  // D-rev10 (review bug 1): a login / OTP / captcha waits (or the page has a password field) and the message is 1-2
  // words that are no command: it is the secret itself. Not stored, not sent to the model, one honest line.
  if (secretWaitOpen(facts.run) && looksLikeSecretReply(raw)) {
    await deps.appendUser(SECRET_NOT_KEPT, { order: first });
    await deps.appendReply(SECRET_IN_CHAT, { tok: 0, by: "code" });
    return { via: "brain", reply: SECRET_IN_CHAT, tools: [], vars: {}, gave: [], failed: false };
  }
  const asked = new Set(facts.run?.waitingFor?.kind === "value" ? facts.run.waitingFor.items.map((i) => i.name) : []);
  const tv = typedValues(raw.trim(), { asked, ...(filled ? { filled } : {}) });
  const secret = hintHasSecret(tv.render([]).forBrain.replace(/\[session\.[a-z0-9_]+\]/g, " "));
  // D-rev10 (review bug 2): only claimed / asked values are saved; the texts are built from what the vault took.
  const gave = !secret && tv.found.length ? await deps.saveValues(tv.found) : [];
  const typed = tv.render(gave);
  await deps.appendUser(secret ? SECRET_NOT_KEPT : typed.forChat, { order: first });
  const message = secret ? SECRET_FOR_BRAIN : typed.forBrain;
  const vars = brainVars({ ...facts, gave }, message, isValue);
  const runOpen = runIsOpen(facts.run);
  const toolState = { runOpen, parked: !!facts.parked }; // M12 J7
  // The first message of a chat is its order: `start` gets the user's own (masked) words, as today's first order did.
  const hands: BrainHands = first && !secret ? { ...deps.hands, start: (_goal, plan, o) => deps.hands.start(message, plan, o) } : deps.hands;

  let thought: { out: BrainOut; tok: number } | null = null;
  try {
    thought = await deps.think(vars);
  } catch (e) {
    if (!(e instanceof AiError)) throw e;
  }
  // D-rev10 (review bug 5): a reply that asks for a password / OTP / PIN / code in the chat is dropped with its tools
  // (a page text may have steered the model): the same path as no answer.
  if (thought && outAsksForSecret(thought.out)) thought = null;
  if (!thought) {
    // No answer from the model: one honest line. A first order still starts (today's path), so the user is not stuck.
    if (first && !secret && !runOpen) {
      await deps.appendReply(THINK_FAILED_START, { tok: 0, by: "code" });
      const tools = await runBrainTools([{ name: "start", goal: message }], hands, { runOpen });
      if (tools.some((t) => !t.ok && t.note)) await deps.appendReply(withNotes("", tools).trim(), { tok: 0, by: "code" });
      return { via: "brain", reply: THINK_FAILED_START, tools, vars, gave, failed: true };
    }
    const line = runOpen ? THINK_FAILED : THINK_FAILED_IDLE;
    await deps.appendReply(line, { tok: 0, by: "code" });
    return { via: "brain", reply: line, tools: [], vars, gave, failed: true };
  }

  const { out, tok } = thought;
  if (out.tools.some((t) => CARD_TOOLS.has(t.name))) {
    // Owner 6 Dec 2026: a plan that starts a task is shown ON the run card as a live checklist (ticked as it goes),
    // so the reply above it is the short line only; other cards keep the plan as a numbered list in the reply.
    const starts = out.tools.some((t) => t.name === "start");
    const plan = starts ? safeSteps(out.steps, asksForSecret) : [];
    await deps.appendReply(plan.length ? out.reply : out.reply + planOf(out), { tok, by: "ai" });
    const tools = await runBrainTools(out.tools, hands, { ...toolState, ...(plan.length ? { plan } : {}) });
    const notes = withNotes("", tools).trim();
    if (notes) await deps.appendReply(notes, { tok: 0, by: "code" });
    return { via: "brain", reply: out.reply, tools, vars, gave, failed: false };
  }
  const tools = await runBrainTools(out.tools, hands, toolState);
  // A tool's code line replaces the model's words when the run cannot do now what they promise (the plan goes too).
  const said = tools.find((t) => t.say)?.say;
  const reply = said ? withNotes(said, tools) : withNotes(out.reply, tools) + planOf(out);
  const buttons = tools.flatMap((t) => t.buttons ?? []).slice(0, 3);
  await deps.appendReply(reply, { tok, by: "ai", ...(buttons.length ? { buttons } : {}) });
  return { via: "brain", reply, tools, vars, gave, failed: false };
}

/**
 * I8: one sentence for a run event (stuck, needs a value, hand-off, done, failed). No tools run from an event (the
 * card below already has its buttons). null: the model gave no answer, or its sentence asked for a password / code in
 * the chat (D-rev10): the card alone says what to do.
 */
export async function brainSentence(facts: BrainFacts, isValue: IsValue | undefined, think: Think): Promise<{ text: string; tok: number; vars: Record<string, string> } | null> {
  const vars = brainVars(facts, "", isValue);
  try {
    const { out, tok } = await think(vars);
    if (asksForSecret(out.reply)) return null; // D-rev10: dropped, the card alone says what to do
    return { text: out.reply.slice(0, 400) + planOf(out), tok, vars };
  } catch (e) {
    if (e instanceof AiError) return null;
    throw e;
  }
}
