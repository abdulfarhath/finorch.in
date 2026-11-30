/**
 * loop 9.7 (brief 2.6): one live line per run ("Step 2 of about 6: <step name>") that updates in place,
 * not a new card per step. Same text on Home (fed by the NDJSON stream, loop 8.1) and in the side panel.
 * Lines carry run ids, a status word, step names and counts only; never a session value (R2, R3).
 */

export type LiveLine = { runId: string; status: string; line: string };

/** The stream events the reducer reads (a structural subset of the web's RunStreamEvent). */
export type LiveLineEvent =
  | { type: "status"; runId: string; status: string; line: string }
  | { type: "end"; runId: string }
  | { type: "dispatch" | "error"; runId?: string };

/** "Step <done + 1>[ of about <expected>][: <step>]". */
export function liveLineText(p: { done: number; expected?: number | null; step?: string | null }): string {
  const of = p.expected ? ` of about ${p.expected}` : "";
  return `Step ${p.done + 1}${of}${p.step ? `: ${p.step}` : ""}`;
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
