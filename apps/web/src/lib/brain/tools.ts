/**
 * M10 I1 + CORE2-2 (SPEC-5 §6): the brain's one tool `brain_reply`: reply text, ONE intent from the controller's
 * allowed list (its enum IS that list, built per turn: `brainToolFor`), and 0..2 card tools (a value box, a choice, a
 * connector). The intent's action is the controller's (lib/controller/handle.ts), never the brain's. Pure: the card
 * actions come in as `BrainHands` from app/(app)/chat/actions.ts, so tests pass fakes. Code checks every call (R2/R3).
 */
import type { CodeTool } from "@orchesh/ai-proxy";
import { scanPii } from "@orchesh/ai-proxy";
import { isSessionValueName, REPLY_CHIP_LEN, REPLY_CHIP_MAX } from "@orchesh/shared";
import { z } from "zod";
import type { TemplateAction } from "../../components/templates/actions";
import type { TemplateCardValue } from "../../components/templates/parse";
import { intentProperty } from "../controller/brain-context";
import { INTENT_NAMES, type IntentName } from "../controller/intent";
import { hintHasSecret } from "../engine/hints";
import { ROUTE_ACTIONS } from "../route-skill-check";
import { asksForSecret } from "./context";

/** CORE2-2: the card tools only. Start, steer, stop, pause, resume and rules are intents now (the controller acts). */
const BRAIN_TOOLS = ["ask_value", "ask_choice", "use_connector", "none"] as const;
type BrainToolName = (typeof BRAIN_TOOLS)[number];
const REPLY_MAX = 600;
const TOOLS_MAX = 2;
/** M12 J8: ask_choice limits (an option is a button label: <= 40 chars, text card `buttons` max 4). */
const QUESTION_MAX = 200;
const OPTION_MAX = 40;
const OPTIONS_MIN = 2;
const OPTIONS_MAX = 4;
/** M12 J8: the plain sentence under the options (never a button). */
const OR_TYPE = "Or type your answer.";
/** Owner 2026-12-06: a plan is sent as data (`steps`) and code draws it as a numbered list: no table tokens. */
const STEPS_MAX = 8;
const STEP_MAX = 60;

/** The brain's tool for one turn: `intent.intent`'s enum is `allowed` (the controller's list for this state). */
export const brainToolFor = (allowed: readonly IntentName[]): CodeTool => ({
  name: "brain_reply",
  description: "Your reply to the user (plain words), the ONE intent of their message from the allowed list, and 0 to 2 card tools.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["reply", "intent", "tools"],
    properties: {
      intent: intentProperty(allowed),
      task_action: { type: "string", enum: [...ROUTE_ACTIONS], description: "The action of the task this message is about (D-rev28)." },
      site: { type: "string", maxLength: 253, description: "The site the message names as where it is done, as a host; none: leave out." },
      reply: { type: "string", minLength: 1, maxLength: REPLY_MAX, description: "What you say to the user: 1-2 short, plain sentences (ASD-STE100); a small markdown table only to compare 2+ things." },
      chips: {
        type: "array",
        maxItems: REPLY_CHIP_MAX,
        items: { type: "string", maxLength: REPLY_CHIP_LEN },
        description: "Only when your reply ends with a question or an offer: 1-3 short answers the user can tap (each 24 chars or less, no values). Never for a final submit, a payment or a DSC / EVC sign, and never a Yes to an approve card.",
      },
      steps: {
        type: "array",
        maxItems: STEPS_MAX,
        items: { type: "string", maxLength: STEP_MAX },
        description: "Only when you give a plan: one short step each, verb first (\"Open the chat app\"). The user's steps start with \"You\". No values.",
      },
      tools: {
        type: "array",
        maxItems: TOOLS_MAX,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name"],
          properties: {
            name: { type: "string", enum: [...BRAIN_TOOLS] },
            value_name: { type: "string", maxLength: 68, description: "ask_value: session.<snake_case>." },
            label: { type: "string", maxLength: 60, description: "ask_value: the plain name of the value." },
            why: { type: "string", maxLength: 80, description: "ask_value: why it is needed." },
            question: { type: "string", maxLength: QUESTION_MAX, description: "ask_choice: the short question." },
            options: {
              type: "array", minItems: OPTIONS_MIN, maxItems: OPTIONS_MAX, items: { type: "string", maxLength: OPTION_MAX },
              description: "ask_choice: 2-4 short answers the user can tap, no values.",
            },
            tool: { type: "string", maxLength: 320, description: "use_connector: the tool name from <connectors>, e.g. demo.list_invoices." },
            input: { type: "object", description: "use_connector: the tool's input. Value NAMES only (session.x), never a value." },
          },
        },
      },
    },
  },
});

/** Every intent allowed: the run events (brainSentence) and the schema tests. */
export const brainTool: CodeTool = brainToolFor(INTENT_NAMES);

/**
 * CORE3 A3b: a chat turn fills more optional fields than a run event (task_action, site, steps, card tool fields), and a
 * model often sends `null` for one it does not use, an enum word of its own, or one step too many. Each of those used to
 * fail the schema and cost a second model call. Code now reads them as "not given" (null), `other` (an unknown
 * task_action), or cuts them to the limit; nothing a user sees or a value passes through here (R2/R3 checks stay in
 * runBrainTools / safeSteps).
 */
const nn = (v: unknown) => (v === null ? undefined : v);
const opt = <T extends z.ZodType>(t: T) => z.preprocess(nn, t.optional());

const zCall = z.object({
  name: z.enum(BRAIN_TOOLS),
  value_name: opt(z.string().max(68)),
  label: opt(z.string().max(60)),
  why: opt(z.string().max(80)),
  // M12 J8: lengths are checked by code again (cleanList); the schema only bounds the size.
  question: opt(z.string().max(QUESTION_MAX)),
  options: opt(z.array(z.string().max(120)).max(6)),
  // C1 (D-conn1): a connector tool by name; its input is checked by the tool's own zod schema in code.
  tool: opt(z.string().max(320)),
  input: opt(z.record(z.string(), z.unknown())),
});
export type BrainCall = z.infer<typeof zCall>;

/** zod mirror of `brain_reply` (call() sends a failing answer back once). */
export const zBrainOut = z.object({
  reply: z.string().trim().min(1).max(REPLY_MAX),
  /** Checked by the controller (zIntent + the allowed list); a missing one is `question` (words only). A bare word is `{ intent }`. */
  intent: z.preprocess((v) => (typeof v === "string" ? { intent: v } : nn(v)), z.record(z.string(), z.unknown()).optional()),
  tools: z.preprocess(nn, z.array(zCall).max(TOOLS_MAX).default([])),
  /** Panel feature 1: reply chips. Bounded here; each is checked by code (reply-chips.ts cleanChips, chip-words.ts). */
  chips: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, 8).map((x) => (typeof x === "string" ? x.slice(0, 80) : "")) : undefined), z.array(z.string()).max(8).optional()),
  steps: z.preprocess((v) => (Array.isArray(v) ? v.slice(0, STEPS_MAX).map((x) => (typeof x === "string" ? x.slice(0, STEP_MAX * 2) : x)) : nn(v)), z.array(z.string()).max(STEPS_MAX).optional()),
  /** D-rev28: the brain's reading of the message as a task (compared by code with the open run's stored action). A word of its own is `other`. */
  task_action: z.preprocess((v) => (v === null || v === undefined ? undefined : (ROUTE_ACTIONS as readonly unknown[]).includes(v) ? v : "other"), z.enum(ROUTE_ACTIONS).optional()),
  site: z.preprocess((v) => (typeof v === "string" ? v.slice(0, 253) : undefined), z.string().optional()),
});
export type BrainOut = z.infer<typeof zBrainOut>;

/** A small button under the brain's reply: an existing template action, never AI text (T6). */
export type BrainButton = { label: string; action: TemplateAction };

/**
 * What one executed tool did. `note`: a short honest line added to the reply when it could not run. `buttons`: shown
 * under the reply (code-made, e.g. [stop] after a pause). `say`: a code line that REPLACES the model's reply, because
 * the run cannot do what the model promised now (owner 2026-12-06: "I search now" while the run waits for the user).
 */
type ToolOutcome = { ok: boolean; note?: string; buttons?: BrainButton[]; say?: string };
export type ToolResult = { name: BrainToolName } & ToolOutcome;

/** The card actions, given by the chat server action (DB). Each returns what happened. */
export interface BrainHands {
  askValue(v: { name: string; label: string; why: string }): Promise<ToolOutcome>;
  /** M12 J8: post the question card with one `say` button per option (built by `choiceCard`). */
  askChoice(c: { question: string; options: string[] }): Promise<ToolOutcome>;
  /**
   * C1 (D-conn1): run a tool of a connected app (lib/connections/run-tool.ts useConnector): it posts its own card (the
   * value-blind result, or the approve card of a "send" tool, D-cc2). Absent: no connector can run here.
   */
  useConnector?(tool: string, input: Record<string, unknown>): Promise<ToolOutcome>;
}

/** A text from the model that may not reach the hands or the store: PII shape or secret-looking. */
const unsafe = (s: string) => scanPii([s]).length > 0 || hintHasSecret(s);
const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/**
 * The model's plan steps as a markdown numbered list for the text card (code draws it, the model sends only words).
 * Each step is one line: list marks, headings and bold marks are removed; a step with PII or a secret shape, a
 * `session.` name or a secret ask is dropped. "" when nothing is left.
 */
export function safeSteps(steps: readonly string[] | undefined, asksForSecret: (s: string) => boolean): string[] {
  return (steps ?? [])
    .map((x) => clean(x).replace(/^(?:[-*+#>]+|\d{1,2}[.)])\s*/, "").replace(/[*`]/g, "").slice(0, STEP_MAX))
    .filter((x) => x && !unsafe(x) && !/session\./i.test(x) && !asksForSecret(x))
    .slice(0, STEPS_MAX);
}
export function stepsMarkdown(steps: readonly string[] | undefined, asksForSecret: (s: string) => boolean): string {
  const ok = safeSteps(steps, asksForSecret);
  return ok.length ? `\n\n${ok.map((x, i) => `${i + 1}. ${x}`).join("\n")}` : "";
}

const NOTES = {
  unsafe: "(I did not pass that on: it looked like personal data.)",
  badName: "(I could not ask for that value.)",
  empty: "(I had nothing to pass on.)",
  badChoice: "(I could not show those choices.)",
  noConnector: "(That app is not connected. Connect it on the connectors page.)",
} as const;

/**
 * M12 J8: a list from the model, cleaned by code: spaces folded, cut to `max` chars, empty and repeated items
 * dropped. null: fewer than `min` or more than `most` items, or any item with a PII / secret shape (the whole list
 * goes: a choice with a value in it is never shown).
 */
function cleanList(raw: readonly string[] | undefined, o: { min: number; most: number; max: number }): string[] | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const r of raw ?? []) {
    const t = clean(r).slice(0, o.max).trim();
    const k = t.toLowerCase();
    if (!t || seen.has(k)) continue;
    if (unsafe(t)) return null;
    seen.add(k);
    out.push(t);
  }
  return out.length >= o.min && out.length <= o.most ? out : null;
}

/**
 * M12 J8: the question card: a text card (`by: "code"`) whose buttons are built here, one `say` action per option
 * (it sends the option as the user's message through the normal order path). "Or type your answer." is a sentence.
 */
export const choiceCard = (question: string, options: readonly string[]): TemplateCardValue => ({
  t: "text", v: 1,
  data: { markdown: `${question}\n\n${OR_TYPE}`, buttons: options.map((o) => ({ label: o, action: { type: "say" as const, text: o } })) },
});

/** Runs the model's card tool calls in order (at most TOOLS_MAX; `none` is skipped). Every text is checked again (R2/R3). */
export async function runBrainTools(calls: readonly BrainCall[], hands: BrainHands): Promise<ToolResult[]> {
  const out: ToolResult[] = [];
  for (const c of calls.slice(0, TOOLS_MAX)) {
    if (c.name === "none") continue;
    const done = (r: ToolOutcome) => out.push({ name: c.name, ...r });
    switch (c.name) {
      case "ask_value": {
        const name = clean(c.value_name);
        if (!isSessionValueName(name)) { done({ ok: false, note: NOTES.badName }); break; }
        const label = clean(c.label) || name.replace(/^session\./, "").replace(/_/g, " ");
        const why = clean(c.why);
        if (unsafe(label) || unsafe(why)) { done({ ok: false, note: NOTES.unsafe }); break; }
        done(await hands.askValue({ name, label, why }));
        break;
      }
      case "ask_choice": {
        const question = clean(c.question).slice(0, QUESTION_MAX);
        const options = cleanList(c.options, { min: OPTIONS_MIN, most: OPTIONS_MAX, max: OPTION_MAX });
        // Options are checked like user text (cleanList); the question too, and it may never ask for a secret here.
        // A run of 4+ digits (an OTP, a code, a number) never goes on a button or the question: the brain is value-blind.
        const digits = (t: string) => /\d{4,}/.test(t);
        if (!question || !options || unsafe(question) || asksForSecret(question) || digits(question) || options.some(digits)) {
          done({ ok: false, note: NOTES.badChoice });
          break;
        }
        done(await hands.askChoice({ question, options }));
        break;
      }
      case "use_connector": {
        const tool = clean(c.tool);
        if (!tool || !hands.useConnector) { done({ ok: false, note: NOTES.noConnector }); break; }
        const input = c.input ?? {};
        // R2: the brain names values; an input with a value or secret shape never reaches the app.
        if (unsafe(JSON.stringify(input))) { done({ ok: false, note: NOTES.unsafe }); break; }
        done(await hands.useConnector(tool, input));
        break;
      }
    }
  }
  return out;
}
