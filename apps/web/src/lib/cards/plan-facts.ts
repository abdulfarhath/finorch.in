/**
 * The run card's checklist facts (moved out of enrich.ts for CORE2-4 so it is tested without the app's imports).
 * Pure: no DB, no React.
 */
import type { RunLoopState } from "@orchesh/db";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Owner 6 Dec 2026: the plan as a checklist. Items up to `planDone` are done; the next one is worked on now (spinner)
 * or, when the run waits for the user, is theirs ("you"); the rest are to do. CORE2-4 (PC-1): only `planDone` ticks
 * (a step whose postcondition passed; a replay that ends done passed every check and sets it to the end), so a run the
 * model ended early ("DONE" with nothing sent) never shows a tick for what the page does not show.
 */
export function planFacts(ls: RunLoopState, status: string): { text: string; state: "todo" | "now" | "done" | "you" }[] {
  const plan = (ls.plan ?? []).slice(0, 8);
  const waits = status === "waiting_human" || status === "ready_to_submit";
  const live = status === "running" || status === "queued" || waits;
  const done = Math.min(ls.planDone ?? 0, plan.length);
  // A step for the user ("You press Send") is theirs once every step before it is done.
  const mine = (i: number) => /^you\b/i.test(plan[i] ?? "");
  return plan.map((text, i) => ({
    text: clip(text, 120),
    state: i < done ? "done" : i === done && live ? (waits || mine(i) ? "you" : "now") : "todo",
  }));
}
