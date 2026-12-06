/**
 * loop 9.7 (brief 2.6): one live line per run ("Step 2 of about 6: <step name>") that updates in place,
 * not a new card per step. Same text on Home (fed by the NDJSON stream, loop 8.1) and in the side panel.
 * Lines carry run ids, a status word, step names and counts only; never a session value (R2, R3).
 */

export type LiveLine = { runId: string; status: string; line: string };

/** The stream events the reducer reads (a structural subset of the web's RunStreamEvent). */
type LiveLineEvent =
  | { type: "status"; runId: string; status: string; line: string }
  | { type: "end"; runId: string }
  | { type: "dispatch" | "error"; runId?: string };

/**
 * M9 H6: the step a live run is on = steps done (run_steps with ok = true) + 1. The panel's live line and the chat's
 * run card both count with this, from the same rows, so they never show two different numbers.
 */
export const stepNoOf = (done: number): number => Math.max(0, done) + 1;

/** "Step <done + 1>[ of about <expected>][: <step>]". */
export function liveLineText(p: { done: number; expected?: number | null; step?: string | null }): string {
  const of = p.expected ? ` of about ${p.expected}` : "";
  return `Step ${stepNoOf(p.done)}${of}${p.step ? `: ${p.step}` : ""}`;
}

const STATUS_WORD: Record<string, string> = {
  queued: "working", running: "working", waiting_human: "your turn", ready_to_submit: "your turn", paused: "paused",
};

/**
 * M9 H6 (owner, 6 Dec: the run card's mono chips): the run card's ONE status line, plain words: "working · step 3",
 * "your turn · step 2", "paused · step 2"; an ended run says only "done" / "failed" / "stopped".
 */
export function runStatusLine(status: string, done: number): string {
  const word = STATUS_WORD[status];
  return word ? `${word} · step ${stepNoOf(done)}` : status;
}

/** One line per run: a status event replaces that run's line in place; `end` drops it; other events change nothing. */
export function liveLines(state: readonly LiveLine[], e: LiveLineEvent): readonly LiveLine[] {
  if (e.type === "end") return state.some((l) => l.runId === e.runId) ? state.filter((l) => l.runId !== e.runId) : state;
  if (e.type !== "status") return state;
  const next: LiveLine = { runId: e.runId, status: e.status, line: e.line };
  const i = state.findIndex((l) => l.runId === e.runId);
  if (i < 0) return [...state, next];
  const old = state[i];
  if (old && old.status === next.status && old.line === next.line) return state;
  return state.map((l, j) => (j === i ? next : l));
}

/** CORE2-5 RN-5: the line of a replay that could not do step `step` after its self-heal (never only "paused"). */
export const NEEDS_REPAIR_LINE = (step: number): string => `needs repair: step ${Math.max(1, Math.trunc(step))}`;
