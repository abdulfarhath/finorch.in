/**
 * M9 H2: what a training run does when a snapshot WAIT finds no page and the run has none yet (pure; tested).
 *
 * Run 01a2486c: the tab was held by the side panel's human step after a hint; each WAIT came back `human_step`, all
 * four were counted as "no page", and the run paused with "The page of web.whatsapp.com did not load" (false alarm).
 * Now only `no_page`, `snapshot_failed`, `exec_error` and unknown codes count. A held tab (HELD: human_step, paused,
 * taken_over) or a `gate` is looked at again after RELOOK_MS without counting. The pause card is posted only when the
 * run is still `running` in phase `explore`; otherwise the count resets quietly.
 */
import { HELD } from "./frames";

export const RELOOK_MS = 1000;
/** A run in these states never looks again (a gone run too); same list as TERMINAL_RUN_STATUSES in @orchesh/db. */
const ENDED: ReadonlySet<string> = new Set(["done", "failed", "stopped"]);
/** Wait between counted looks. */
export const RETRY_MS = 3000;
/** The look that posts the "did not load" card (the first three only look again). */
export const NO_PAGE_PAUSE_AT = 4;

export type FailureClass = "held" | "no_page";

/** `held`: the tab is the user's for now (or a gate is open); `no_page`: the page really did not answer. */
export const failureClass = (failure: string | undefined): FailureClass =>
  failure !== undefined && (HELD.has(failure) || failure === "gate") ? "held" : "no_page";

export type SnapFailStep =
  | { do: "relook"; fails: number; ms: number }
  | { do: "retry"; fails: number; ms: number }
  | { do: "pause"; fails: 0 }
  | { do: "quiet"; fails: 0 };

/** Next step and the new count, from the failure code, the count so far and the run's status + phase now. */
export function snapFailStep(
  failure: string | undefined,
  fails: number,
  run: { status: string; phase?: string } | undefined,
): SnapFailStep {
  if (failureClass(failure) === "held") return run && !ENDED.has(run.status) ? { do: "relook", fails, ms: RELOOK_MS } : { do: "quiet", fails: 0 };
  const n = fails + 1;
  if (n < NO_PAGE_PAUSE_AT) return { do: "retry", fails: n, ms: RETRY_MS };
  return run?.status === "running" && run.phase === "explore" ? { do: "pause", fails: 0 } : { do: "quiet", fails: 0 };
}
