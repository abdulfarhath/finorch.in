/**
 * Calm chat (owner, 15 Dec 2026: "same look in the extension side panel and the web chat"): what the side panel shows
 * for a run, from its run view. Pure (no DOM, no chrome.*), so the test reads it; sidepanel.ts draws it.
 * - `panelSteps`: the compact step list (stepView of @orchesh/shared): the last done steps ✓, the step now, yours.
 * - `panelProblem`: a stuck step or a page that did not load as the chat's problem card (problemOf): a title line,
 *   one hint line and "What I tried". The panel's buttons: [done] (stuck_done), [I'll do it] (brings the run's tab to
 *   the front) and stop; "try again" and "details" are the chat's.
 * Intents and counts only: never a value (R2/R3).
 */
import { problemOf, stepView, type Problem, type StepItem, type StepState } from "@orchesh/shared";
import { siteName } from "./handoff-words.ts";
import type { RunView } from "./run-ui.ts";

const STATE: Record<NonNullable<RunView["progress"]>["steps"][number]["state"], StepState> = {
  saved: "done", done: "done", working: "now", next_gate: "you", you: "you", failed: "fail",
};

export type PanelSteps = { items: StepItem[]; hiddenDone: number };

/** A value name in a step's words ([session.x], file.y): dropped on screen (the step says what, never which value). */
const VALUE_NAME = /\[?\b(session|file)\.[a-z0-9_]+\]?/gi;
const stepText = (intent: string) => {
  const t = intent.replace(VALUE_NAME, " ").replace(/\s+/g, " ").replace(/[\s.:;,]+$/, "").trim();
  return t.length > 60 ? `${t.slice(0, 59).trimEnd()}…` : t;
};

/** The run's steps as a few lines; null when the run has none yet. */
export function panelSteps(v: RunView | undefined): PanelSteps | null {
  const steps = v?.progress?.steps ?? [];
  if (!steps.length) return null;
  const view = stepView(steps.map((s) => ({ text: stepText(s.intent), state: STATE[s.state] })), { keepDone: 3, keepTodo: 1 });
  return { items: view.items, hiddenDone: view.hiddenDone };
}

/** The problem card of a stuck step (null: the run is not stuck). */
export function panelProblem(v: RunView | undefined, host: string | undefined): Problem | null {
  if (v?.phase !== "stuck" || !v.stuck) return null;
  const site = host ? siteName(host) : null;
  const p = v.stuck.load
    ? problemOf({ lines: ["The page did not load."], site, stepNo: 1 })
    : problemOf({ lines: [`I could not do: ${v.stuck.intent}.`], site, stepNo: 1, retryCount: v.stuck.tries ?? 0 });
  return { ...p, next: p.next.filter((n) => n === "done" || n === "self" || n === "stop") };
}

/** The mark of a step line (the word carries the state for screen readers). */
export const STEP_MARK: Record<StepState, { mark: string; word: string }> = {
  done: { mark: "✓", word: "done" },
  now: { mark: "", word: "working on it" },
  you: { mark: "●", word: "your turn" },
  fail: { mark: "×", word: "not done" },
  todo: { mark: "○", word: "to do" },
};
