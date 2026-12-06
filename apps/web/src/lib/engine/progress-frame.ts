/**
 * The `progress` frame to the extension (CONTRACT §4.1, X8), pure so it can be tested without the run loop's imports
 * (moved out of training.ts at merge D-merge-m11, no behaviour change).
 */
import type { RecipeStep } from "@orchesh/shared";

export type ProgressStep = { intent: string; state: "working" | "saved" | "done" | "failed" | "next_gate" | "you"; method?: "ai" | "human" };

/** `progress` (CONTRACT §4.1, X8): saved count and the last steps; `waiting` = a last row for the current hold. */
export function progressFrame(saved: RecipeStep[], current?: ProgressStep) {
  const steps: ProgressStep[] = saved.slice(-11).map((s) => ({
    intent: (s.intent || "step").slice(0, 120),
    state: s.by === "you" ? "you" : "saved",
    method: s.by === "ai" ? "ai" : "human",
  }));
  if (current) steps.push({ ...current, intent: current.intent.slice(0, 120) || "working" });
  // M13.2: the last saved step, when it is an action step (AI or the user's one stuck step), may take one masked
  // thumbnail. Never a gate step (login, OTP, payment...): those are the user's. The extension takes it only the
  // first time it sees the id, and not while a hold row (next_gate) is the last row.
  const last = saved.at(-1);
  const thumb = last && !last.gate ? { thumb_step: last.id } : {};
  return { t: "progress" as const, saved: Math.min(1000, saved.length), steps: steps.slice(-12), ...thumb };
}
