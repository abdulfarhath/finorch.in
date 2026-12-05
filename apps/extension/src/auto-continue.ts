// M10 I5 (b): auto-continue at a LOGIN / OTP / CAPTCHA gate (FIX_DECISIONS_TAKEN D-hands2). While such a gate is
// open the worker looks at the run tab now and then (a LOCAL snapshot, never sent: no snapshot leaves during a gate)
// and feeds each look here. Pure: no chrome.*, no DOM, so root `tsx --test` runs it.
//
// The gate is finished when the gate's own field was seen, is gone now, the page moved (URL path or page fingerprint
// differs from the gate's page), the page has controls (not a blank / loading page), and the same page stayed for
// AUTO_STABLE_MS. Then the worker sends the same `continue` as the user's button (with `auto: true`). SUBMIT and
// PAYMENT never: the user's own press is the signal there (D-108).
import { mayAutoContinue } from "@orchesh/shared";

/** How long the finished page must stay the same before the run goes on. */
export const AUTO_STABLE_MS = 1500;
/** Fewer actionable controls than this = a blank or loading page: not proof of anything. */
const MIN_CONTROLS = 2;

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
}

/** Next watch state for one look (null: no look possible now) at time `now`; `fire` = send continue now. */
export function autoContinueStep(w: AutoWatch, look: GateLook | null, now: number): { w: AutoWatch; fire: boolean } {
  if (!mayAutoContinue(w.kind)) return { w, fire: false };
  if (!look) return { w: { ...w, since: undefined, at: undefined }, fire: false };
  const next: AutoWatch = { ...w };
  if (look.kinds.includes(w.kind)) next.start = { path: look.path, sig: look.sig }; // the gate's page, newest look
  const s = next.start;
  const finished = !!s && !look.kinds.includes(w.kind) && look.controls >= MIN_CONTROLS && (look.path !== s.path || look.sig !== s.sig);
  if (!finished) return { w: { ...next, since: undefined, at: undefined }, fire: false };
  if (next.at === look.sig && next.since !== undefined) return { w: next, fire: now - next.since >= AUTO_STABLE_MS };
  return { w: { ...next, since: now, at: look.sig }, fire: false };
}
