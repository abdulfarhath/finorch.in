/**
 * Lean tab: when a masked screenshot is worth taking. A screenshot of a big app costs 0.5-0.8 s and memory in the user's tab
 * (run 01a25c21: a chat web app crashed), so it is taken only when it helps a model decide:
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

/** D-fastA: the clickable roles whose names make the table useful (a field is named by its label, never by its value). */
const CLICKABLE = new Set<string>(["button", "link", "tab"]);
/** D-fastA: a page with at least this many clickables, of which at least half have no name, is read with a screenshot. */
export const THIN_MIN_CLICKABLES = 2;
export const THIN_UNNAMED_SHARE = 0.5;

/**
 * D-fastA (option A): the element table is not enough to read this page: most of its clickable elements have no name (an
 * icon-only or image-only toolbar, tiles drawn as pictures, a canvas app's few unnamed controls). Only then does a routine
 * step's page read get a masked screenshot too; a page whose controls are named is read from the table alone.
 * Structure only (roles and whether a label exists): no page text is read here.
 */
export function tableThin(s: { els: readonly { role: string; label?: string; drag?: true }[] }): boolean {
  const clickables = s.els.filter((e) => CLICKABLE.has(e.role) || e.drag);
  if (clickables.length < THIN_MIN_CLICKABLES) return false;
  const unnamed = clickables.filter((e) => !(e.label ?? "").trim()).length;
  return unnamed / clickables.length >= THIN_UNNAMED_SHARE;
}
