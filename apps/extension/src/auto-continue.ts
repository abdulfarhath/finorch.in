// M10 I5 (b): auto-continue at a LOGIN / OTP / CAPTCHA gate (FIX_DECISIONS_TAKEN D-hands2). While such a gate is
// open the worker looks at the run tab now and then (a LOCAL snapshot, never sent: no snapshot leaves during a gate)
// and feeds each look here. Pure: no chrome.*, no DOM, so root `tsx --test` runs it.
//
// The gate is finished when the gate's own field was seen, is gone now, the page moved (URL path or page fingerprint
// differs from the gate's page), the page has controls (not a blank / loading page), and the same page stayed for
// AUTO_STABLE_MS. Then the worker sends the same `continue` as the user's button (with `auto: true`). SUBMIT and
// PAYMENT never: the user's own press is the signal there (D-108).
//
// D-rev11 (R4): the page alone never ends a gate. The watch fires only after the user's own input in the gate's tab
// since the gate opened (`input`: a trusted key / pointer press, reported by the content script; a page script cannot
// fake `isTrusted`) AND a proof that the user signed in (`proof`: a trusted form submit, or typing into a secret field
// that then held text) made while the gate's field was still on the page. A click on a "Login with OTP" tab or an SPA
// re-render has no such proof; a failed try that re-renders the form drops the old proof. It fires once per watch.
import { mayAutoContinue } from "@orchesh/shared";

/** How long the finished page must stay the same before the run goes on. */
export const AUTO_STABLE_MS = 1500;
/** Fewer actionable controls than this = a blank or loading page: not proof of anything. */
const MIN_CONTROLS = 2;
/** A proof that arrives this long after the first look without the field still counts (the message races the look). */
export const PROOF_SLACK_MS = 750;

/** The content script's trusted-input signal (D-rev11): a key / pointer press, typing into a secret field, a submit. */
export type UserInput = "press" | "secret" | "submit";

/** One value-blind look at the run tab: path, fingerprint, the gate kinds the detector sees, actionable controls. */
export interface GateLook {
  path: string;
  sig: string;
  kinds: readonly string[];
  controls: number;
}

/**
 * The watch of one open gate. `start` = the last look that showed the gate's kind (its field); none yet = never seen,
 * so nothing counts. `since` / `at` = when the finished page (`at` = its fingerprint) was first seen.
 */
export interface AutoWatch {
  kind: string;
  start?: { path: string; sig: string };
  since?: number;
  at?: string;
  /** D-rev11: a trusted user input in the gate's tab since the gate opened. */
  input?: boolean;
  /** D-rev11: a trusted submit or secret typing while the gate's field was on the page (not after it was gone). */
  proof?: boolean;
  /** D-rev11: time of the first look without the gate's field (after it was seen); cleared when it shows again. */
  gone?: number;
  /** D-rev11: fired once; never again in this watch. */
  fired?: boolean;
}

/** D-rev11: a trusted user input reported from the gate's tab at time `now`. */
export function noteUserInput(w: AutoWatch, what: UserInput, now: number): AutoWatch {
  const next: AutoWatch = { ...w, input: true };
  if (what !== "press" && (w.gone === undefined || now <= w.gone + PROOF_SLACK_MS)) next.proof = true;
  return next;
}

/** Next watch state for one look (null: no look possible now) at time `now`; `fire` = send continue now. */
export function autoContinueStep(w: AutoWatch, look: GateLook | null, now: number): { w: AutoWatch; fire: boolean } {
  if (w.fired || !mayAutoContinue(w.kind)) return { w, fire: false };
  if (!look) return { w: { ...w, since: undefined, at: undefined }, fire: false };
  const next: AutoWatch = { ...w };
  if (look.kinds.includes(w.kind)) {
    // The gate's form came back changed (an error after a failed try): a proof from before it does not count.
    if (next.start && (next.start.path !== look.path || next.start.sig !== look.sig)) next.proof = undefined;
    next.start = { path: look.path, sig: look.sig }; // the gate's page, newest look
    next.gone = undefined;
  } else if (next.start && next.gone === undefined) next.gone = now;
  const s = next.start;
  const finished = !!s && !look.kinds.includes(w.kind) && look.controls >= MIN_CONTROLS && (look.path !== s.path || look.sig !== s.sig);
  if (!finished || !next.input || !next.proof) return { w: { ...next, since: undefined, at: undefined }, fire: false };
  if (next.at === look.sig && next.since !== undefined) {
    const fire = now - next.since >= AUTO_STABLE_MS;
    return { w: fire ? { ...next, fired: true } : next, fire };
  }
  return { w: { ...next, since: now, at: look.sig }, fire: false };
}
