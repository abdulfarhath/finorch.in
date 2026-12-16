/**
 * Live run 9 (demoqa-text-l1..l3, msg-send-l1/l2, main 74ee6b4): code pressed demoqa's Submit (an ordinary site, D-stop5) and the
 * page answered ON THE SAME PAGE: the output box under the form showed "Name:Test User", "Email:…". That box is free page text the
 * user typed, so the value-blind snapshot keeps it as shape only, the explorer's table drops shape-only text, the masked screenshot
 * is not taken on a form page, and no receipt word shows. The explorer saw an unchanged page 4 times and the user was handed "the
 * step after Submit".
 *
 * Code now reads the answer itself, value-blind: the page has the same signature as when Submit was pressed, MORE free text rows
 * than it had then (counted, never read), and no field or message in error. That is the page's answer to the Submit. Pure.
 */
import type { Snapshot } from "@orchesh/snapshot";

/** Free text rows of a snapshot (labelled or shape only): a count, never a word. */
export const textRows = (s: Pick<Snapshot, "els">): number => s.els.reduce((n, e) => n + (e.role === "text" ? 1 : 0), 0);

/** A field in error or an error message on the page (demoqa's refused email box reads state=error). */
export const showsError = (s: Pick<Snapshot, "els">): boolean => s.els.some((e) => e.role === "error" || e.state === "error");

/**
 * Did the page answer the Submit on the same page? `before`: textRows of the page when the Submit was pressed (the gate's
 * `texts`); `sig`: that page's signature. Another page is not this answer (the receipt / page checks cover it).
 */
export function answeredOnPage(before: number | undefined, sig: string, after: Pick<Snapshot, "els" | "page_sig">): boolean {
  if (before === undefined || after.page_sig !== sig) return false;
  return !showsError(after) && textRows(after) > before;
}

/** The explorer's note while such an answer stands (code fact, no page text): given with every call until a new step is saved. */
export const SUBMIT_ANSWERED_NOTE =
  "Your last step pressed Submit and it WORKED: the page answered on the same page (new text appeared below the form; its words are hidden from you because they show back what was sent, so the table looks the same) and no error shows. Do NOT press it again, and do not scroll or read the page to check it. If the goal ends with this submit, answer DONE (code checked the page).";

/** The final check's code fact for such an answer (no page text, no value). */
export const SUBMIT_ANSWERED_FACT =
  "Code fact: the last step pressed Submit and the browser saw the page answer on the same page: new text appeared below the form and no error shows. That text shows back what was sent, so it is hidden from you on purpose: hidden output is no reason for unsure; judge the submit by this fact.";

/**
 * The last saved step is a Submit code pressed whose page answered (`at` = the step count right after it) and the tab is still
 * on that page. The run's state (`tr.submitAnswered`), not model words.
 */
export const answeredLast = (a: { at: number; sig: string } | undefined, steps: number, snap: Pick<Snapshot, "page_sig"> | undefined): boolean =>
  !!a && a.at === steps && !!snap && snap.page_sig === a.sig;
