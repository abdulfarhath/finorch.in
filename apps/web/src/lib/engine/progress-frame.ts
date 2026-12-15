/**
 * The `progress` frame to the extension (CONTRACT §4.1, X8), pure so it can be tested without the run loop's imports
 * (moved out of training.ts at merge D-merge-m11, no behaviour change).
 */
import { planProgress, type PlanProgress, type PlanWait, type RecipeStep } from "@orchesh/shared";

export type ProgressStep = { intent: string; state: "working" | "saved" | "done" | "failed" | "next_gate" | "you"; method?: "ai" | "human" };

/**
 * Panel feature 5: what the item after the ticked ones shows, from the run's state. The tick count itself is never
 * decided here: it is the engine's `planDone` (tab checks only, CORE2-4 PC-1). A run the user holds (a gate, a pause, a
 * take over, a choice in the chat, an outside page) waits for them; a stuck step is a red cross with its reason.
 */
export function planWaitOf(s: {
  status: string; openGate?: string | null; phase?: string; held?: "pause" | "take_over";
  stuck?: { tries: number; load?: true };
}): PlanWait {
  if (s.status === "done" || s.status === "stopped" || s.status === "failed") return { kind: "idle" };
  if (s.held === "take_over") return { kind: "you" };
  if (s.phase === "stuck" && s.stuck) return { kind: "fail", why: s.stuck.load ? "the page did not load" : `tried ${s.stuck.tries} ${s.stuck.tries === 1 ? "time" : "times"}` };
  if (s.openGate || s.status === "waiting_human" || s.status === "ready_to_submit" || s.status === "paused") return { kind: "you" };
  if (s.phase === "gate" || s.phase === "ask" || s.phase === "rule" || s.phase === "away" || s.phase === "review") return { kind: "you" };
  return { kind: "working" };
}

/** The run's checklist for the `progress` frame (absent without a plan). */
export const planOf = (ls: { plan?: string[]; planDone?: number }, wait: PlanWait): PlanProgress | undefined => planProgress(ls.plan, ls.planDone, wait);

/** `progress` (CONTRACT §4.1, X8): saved count and the last steps; `waiting` = a last row for the current hold. */
export function progressFrame(saved: RecipeStep[], current?: ProgressStep, plan?: PlanProgress) {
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
  return { t: "progress" as const, saved: Math.min(1000, saved.length), steps: steps.slice(-12), ...thumb, ...(plan ? { plan } : {}) };
}
