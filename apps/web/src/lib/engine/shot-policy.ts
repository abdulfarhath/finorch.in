/**
 * Lean tab: when a masked screenshot is worth taking. A screenshot of a big app costs 0.5-0.8 s and memory in the user's tab
 * (run 01a25c21: WhatsApp Web crashed), so it is taken only when it helps a model decide:
 *  - the end-of-task check (DONE): the final look that says whether the page shows the result;
 *  - after a failure or a doubt: a failed try, the code's retry ladder, a note left by a failed check or a STUCK.
 * A routine step on a page the table already describes gets the table alone. (R2/R3 are untouched: every shot that is taken
 * still goes through the extension's mask and the server's acceptShot.)
 */
export interface ShotState {
  /** The run's failed model tries on this step. */
  tries: number;
  /** The note the explorer is re-asked with (a failed act, a refused DONE, a failed check, a STUCK re-ask). */
  lastError?: string | undefined;
  /** The code's retry ladder is running. */
  ladder?: unknown;
}

export function shotNeededForExplore(s: ShotState): boolean {
  return s.tries > 0 || !!s.lastError || !!s.ladder;
}

/** End-of-task looks (a look with a masked screenshot before DONE is decided) per run: a page that keeps changing under it must not loop. */
export const DONE_LOOKS_MAX = 2;
export const doneLookAllowed = (looksSoFar: number): boolean => looksSoFar < DONE_LOOKS_MAX;
