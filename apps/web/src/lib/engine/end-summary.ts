/**
 * M12 J11: the facts of a run's end sentence (the words are say.ts resultWords). Pure: no DB, no React.
 * Step intents and gate kinds only, never a value (R2/R3).
 */
import type { RecipeStep } from "@orchesh/shared";

/**
 * A replay of the saved script calls the model only to repair a step whose page changed (loop.ts "repair"); a step
 * that replays as saved uses none. Until the subagent has replay runs of its own, this small share per step stands
 * in for those repairs.
 */
// shortcut: fixed share of a repair per replayed step — upgrade: tune it from the average repair tokens of all replays
export const REPLAY_TOKENS_PER_STEP = 50;

/** About N tokens for the next run: the average of the subagent's finished replays, else the per-step estimate. */
export function replayEstimate(avgReplay: number | null | undefined, steps: readonly Pick<RecipeStep, "gate">[]): number {
  if (avgReplay !== null && avgReplay !== undefined) return Math.max(0, Math.round(avgReplay));
  return steps.filter((s) => !s.gate).length * REPLAY_TOKENS_PER_STEP;
}

/** The saved steps as "what was done" items (max 200): the AI's and the user's own steps, and the gates. */
export function doneSteps(steps: readonly Pick<RecipeStep, "intent" | "gate" | "by">[]): { text: string; by: "ai" | "you" | "gate"; gate?: string }[] {
  return steps.slice(0, 200).map((s) =>
    s.gate ? { text: s.intent.slice(0, 120), by: "gate" as const, gate: s.gate } : { text: s.intent.slice(0, 120), by: s.by === "you" ? "you" as const : "ai" as const });
}
