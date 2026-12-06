/**
 * M10 I1: the brain's one tool `brain_reply` (reply text + 0..2 tool calls) and the code that runs those calls.
 * Pure: the real actions (start a run, steer, ask for a value, run control, keep a rule) come in as `BrainHands`
 * from app/(app)/chat/actions.ts, so tests pass fakes. Code checks every call before it runs (R2/R3, R4, state).
 */
import type { CodeTool } from "@orchesh/ai-proxy";
import { scanPii } from "@orchesh/ai-proxy";
import { isSessionValueName } from "@orchesh/shared";
import { z } from "zod";
import type { TemplateAction } from "../../components/templates/actions";
import type { TemplateCardValue } from "../../components/templates/parse";
import { hintHasSecret } from "../engine/hints";
import { asksForSecret } from "./context";

const BRAIN_TOOLS = ["start", "steer", "ask_value", "pause", "resume", "stop", "remember", "ask_choice", "use_connector", "none"] as const;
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

export const brainTool: CodeTool = {
  name: "brain_reply",
  description: "Your reply to the user (plain words) and 0 to 2 tool calls for the hands.",
  input_schema: {
    type: "object",
    additionalProperties: false,
    required: ["reply", "tools"],
    properties: {
      reply: { type: "string", minLength: 1, maxLength: REPLY_MAX, description: "What you say to the user: 1-2 short, plain sentences (ASD-STE100); a small markdown table only to compare 2+ things." },
      steps: {
        type: "array",
        maxItems: STEPS_MAX,
        items: { type: "string", maxLength: STEP_MAX },
        description: "Only when you give a plan: one short step each, verb first (\"Open WhatsApp\"). The user's steps start with \"You\". No values.",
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
            goal: { type: "string", maxLength: 400, description: "start: the task in the user's own words." },
            guidance: { type: "string", maxLength: 200, description: "steer: a short instruction for the hands." },
            value_name: { type: "string", maxLength: 68, description: "ask_value: session.<snake_case>." },
            label: { type: "string", maxLength: 60, description: "ask_value: the plain name of the value." },
            why: { type: "string", maxLength: 80, description: "ask_value: why it is needed." },
            rule: { type: "string", maxLength: 300, description: "remember: the rule in one plain sentence." },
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
};

const zCall = z.object({
  name: z.enum(BRAIN_TOOLS),
  goal: z.string().max(400).optional(),
  guidance: z.string().max(200).optional(),
  value_name: z.string().max(68).optional(),
  label: z.string().max(60).optional(),
  why: z.string().max(80).optional(),
  rule: z.string().max(300).optional(),
  // M12 J8: lengths are checked by code again (cleanList); the schema only bounds the size.
  question: z.string().max(QUESTION_MAX).optional(),
  options: z.array(z.string().max(120)).max(6).optional(),
  // C1 (D-conn1): a connector tool by name; its input is checked by the tool's own zod schema in code.
  tool: z.string().max(320).optional(),
  input: z.record(z.string(), z.unknown()).optional(),
});
export type BrainCall = z.infer<typeof zCall>;

/** zod mirror of `brain_reply` (call() sends a failing answer back once). */
export const zBrainOut = z.object({
  reply: z.string().trim().min(1).max(REPLY_MAX),
  tools: z.array(zCall).max(TOOLS_MAX),
  steps: z.array(z.string().max(STEP_MAX * 2)).max(STEPS_MAX).optional(),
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

/** The real actions, given by the chat server action (DB + run loop). Each returns what happened. */
export interface BrainHands {
  /**
   * `plan`: the checked plan steps the reply showed; the run card draws them as a live checklist. `side` (M12 J7): a
   * run is open; park it (pause, reason "side task") and start this task in the same chat.
   */
  start(goal: string, plan?: string[], o?: { side?: boolean }): Promise<ToolOutcome>;
  steer(guidance: string): Promise<ToolOutcome>;
  askValue(v: { name: string; label: string; why: string }): Promise<ToolOutcome>;
  control(action: "pause" | "resume" | "stop"): Promise<ToolOutcome>;
  remember(rule: string): Promise<ToolOutcome>;
  /** M12 J8: post the question card with one `say` button per option (built by `choiceCard`). */
  askChoice(c: { question: string; options: string[] }): Promise<ToolOutcome>;
  /**
   * C1 (D-conn1): run a tool of a connected app (lib/connections/run-tool.ts useConnector): it posts its own card (the
   * value-blind result, or the approve card of a "send" tool, D-cc2). Absent: no connector can run here.
   */
  useConnector?(tool: string, input: Record<string, unknown>): Promise<ToolOutcome>;
}

/**
 * Tool state the code checks: is a run open in this chat (steer / control; a `start` then is a side task, J7), the
 * reply's checked plan steps (for the run card), and is a run of this chat parked for a side task (`resume` then goes
 * back to it; no second park).
 */
type ToolState = { runOpen: boolean; plan?: string[]; parked?: boolean };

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
  noRun: "(There is no open task to pass that to.)",
  unsafe: "(I did not pass that on: it looked like personal data.)",
  badName: "(I could not ask for that value.)",
  empty: "(I had nothing to pass on.)",
  parked: "(Another task is already parked for a side task. Finish or stop this one first.)",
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

/**
 * Runs the model's tool calls in order (at most TOOLS_MAX; `none` is skipped). Code decides: `start` only with no
 * open run, `steer` / control only with one; every text is checked again (R2/R3) before it leaves.
 */
export async function runBrainTools(calls: readonly BrainCall[], hands: BrainHands, state: ToolState): Promise<ToolResult[]> {
  const out: ToolResult[] = [];
  let runOpen = state.runOpen;
  for (const c of calls.slice(0, TOOLS_MAX)) {
    if (c.name === "none") continue;
    const done = (r: ToolOutcome) => out.push({ name: c.name, ...r });
    switch (c.name) {
      case "start": {
        const goal = clean(c.goal);
        if (!goal) { done({ ok: false, note: NOTES.empty }); break; }
        if (unsafe(goal)) { done({ ok: false, note: NOTES.unsafe }); break; }
        // M12 J7: a start while a run is open is a side task: the hands park the open run first. One parked run.
        if (runOpen && state.parked) { done({ ok: false, note: NOTES.parked }); break; }
        const r = runOpen ? await hands.start(goal, state.plan, { side: true }) : await hands.start(goal, state.plan);
        if (r.ok) runOpen = true;
        done(r);
        break;
      }
      case "steer": {
        const g = clean(c.guidance);
        if (!runOpen) { done({ ok: false, note: NOTES.noRun }); break; }
        if (!g) { done({ ok: false, note: NOTES.empty }); break; }
        if (unsafe(g)) { done({ ok: false, note: NOTES.unsafe }); break; }
        done(await hands.steer(g));
        break;
      }
      case "ask_value": {
        const name = clean(c.value_name);
        if (!isSessionValueName(name)) { done({ ok: false, note: NOTES.badName }); break; }
        const label = clean(c.label) || name.replace(/^session\./, "").replace(/_/g, " ");
        const why = clean(c.why);
        if (unsafe(label) || unsafe(why)) { done({ ok: false, note: NOTES.unsafe }); break; }
        done(await hands.askValue({ name, label, why }));
        break;
      }
      case "pause":
      case "resume":
      case "stop":
        // M12 J7: `resume` with no open run goes back to the parked one.
        if (!runOpen && !(c.name === "resume" && state.parked)) { done({ ok: false, note: NOTES.noRun }); break; }
        done(await hands.control(c.name));
        break;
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
      case "remember": {
        const rule = clean(c.rule);
        if (!rule) { done({ ok: false, note: NOTES.empty }); break; }
        if (unsafe(rule)) { done({ ok: false, note: NOTES.unsafe }); break; }
        done(await hands.remember(rule));
        break;
      }
    }
  }
  return out;
}
