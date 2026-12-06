/**
 * D-rev20 (review 1 + 2): what happens when a run loses its browser or its tab. Pure (no `@/` imports): `pnpm test`.
 *
 * Rule (one hands-run per browser, A2): a new `start` always takes the browser; the extension never refuses it. The
 * old run is told by the server: when its socket closes (replaced by another chat's run, or dropped) and stays closed
 * for BROWSER_GRACE_MS, a running or waiting run moves to waiting_human with gate SETUP, and its chat shows the line
 * "waiting for the browser". Input in that chat (or its [continue]) sends its `start` again with its pin; the
 * reconnect closes the SETUP gate and the run goes on. A pinned run whose tab is gone waits the same way ("the tab
 * closed"); it never moves to another tab.
 */
export const BROWSER_GRACE_MS = 8_000;

export type HoldWhy = "browser" | "tab";

/** True when a run in `status` waits for the user once its socket is lost. `phase`: the training phase, if any. */
export function holdsOnLoss(status: string, phase?: string): boolean {
  if (phase === "stuck") return false; // a human step: the run already waits for the user
  return status === "running" || status === "waiting_human";
}

/** The chat line of a run held for its browser or tab. */
export function holdLine(why: HoldWhy): string {
  return why === "browser"
    ? "This task is waiting for the browser: another task uses it now. Write here or press continue to go on with this one."
    : "the tab closed. This task works only in its own tab. Open the site in a tab, then press use this tab.";
}

/** True when input in the run's chat should send the run's `start` again (the run is open and has no socket). */
export function needsStartAgain(status: string, socket: boolean): boolean {
  return !socket && (status === "running" || status === "waiting_human" || status === "ready_to_submit");
}

/**
 * A `result` frame the loops must read as "held, the act did not run" (the extension answered `tab_gone`: the pinned
 * tab is gone, so nothing ran and no other tab was used). null: hand the frame on as it is.
 */
export function heldResult(r: { ok: boolean; failure?: string }): { ok: false; failure: "paused" } | null {
  return !r.ok && r.failure === "tab_gone" ? { ok: false, failure: "paused" } : null;
}

/**
 * CORE2-5 phase 2: a browser or tab hold marks its SETUP gate with this step id (no recipe step has it). Only a marked
 * gate ends when the run's socket is back; an A1 SETUP wait (token cap, site rule, could not open) has no step id and
 * ends only by the user's continue.
 */
export const holdStep = (why: HoldWhy): string => `~hold:${why}`;
/** The marker after its chat was told "the browser is free" (the browser queue tells one run at a time). */
export const toldStep = (step: string): string => `${step}:told`;
export const isHoldGate = (kind: string | null | undefined, stepId: string | null | undefined): boolean =>
  kind === "SETUP" && !!stepId && stepId.startsWith("~hold:");

/** The browser line for the next run in the queue. */
export const BROWSER_FREE_LINE = "The browser is free now. Write here or press continue to go on with this task.";

/**
 * CORE2-5 phase 2 (A2, the browser queue): when the hands-run ends, the oldest run that waits for the browser is told
 * (one at a time: none while a told run has not taken the browser yet). Rows: open SETUP gates of the user's runs.
 */
export function nextInQueue(rows: readonly { runId: string; stepId: string | null; openedAt: Date }[]): string | null {
  const waiting = rows.filter((r) => r.stepId?.startsWith(holdStep("browser")));
  if (waiting.some((r) => r.stepId === toldStep(holdStep("browser")))) return null;
  const first = waiting.filter((r) => r.stepId === holdStep("browser")).sort((a, b) => a.openedAt.getTime() - b.openedAt.getTime())[0];
  return first?.runId ?? null;
}
