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
import { hintHasSecret } from "../engine/hints";

export const BRAIN_TOOLS = ["start", "steer", "ask_value", "pause", "resume", "stop", "remember", "none"] as const;
export type BrainToolName = (typeof BRAIN_TOOLS)[number];
export const REPLY_MAX = 600;
export const TOOLS_MAX = 2;
/** Owner 2026-12-06: a plan is sent as data (`steps`) and code draws it as a numbered list: no table tokens. */
export const STEPS_MAX = 8;
export const STEP_MAX = 60;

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
export type ToolOutcome = { ok: boolean; note?: string; buttons?: BrainButton[]; say?: string };
export type ToolResult = { name: BrainToolName } & ToolOutcome;

/** The real actions, given by the chat server action (DB + run loop). Each returns what happened. */
export interface BrainHands {
  /** `plan`: the checked plan steps the reply showed; the run card draws them as a live checklist. */
  start(goal: string, plan?: string[]): Promise<ToolOutcome>;
  steer(guidance: string): Promise<ToolOutcome>;
  askValue(v: { name: string; label: string; why: string }): Promise<ToolOutcome>;
  control(action: "pause" | "resume" | "stop"): Promise<ToolOutcome>;
  remember(rule: string): Promise<ToolOutcome>;
}

/** Tool state the code checks: is a run open in this chat (steer / control) or none (start). */
export type ToolState = { runOpen: boolean; plan?: string[] };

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
  runOpen: "(A task is already open in this chat, so I did not start another.)",
  unsafe: "(I did not pass that on: it looked like personal data.)",
  badName: "(I could not ask for that value.)",
  empty: "(I had nothing to pass on.)",
} as const;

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
        if (runOpen) { done({ ok: false, note: NOTES.runOpen }); break; }
        if (!goal) { done({ ok: false, note: NOTES.empty }); break; }
        if (unsafe(goal)) { done({ ok: false, note: NOTES.unsafe }); break; }
        const r = await hands.start(goal, state.plan);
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
        if (!runOpen) { done({ ok: false, note: NOTES.noRun }); break; }
        done(await hands.control(c.name));
        break;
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
