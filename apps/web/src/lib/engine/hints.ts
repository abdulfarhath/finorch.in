/**
 * D-119 (changed 6 Dec 2026): a hint typed in the chat while a training run waits for the user's step (stuck, not a
 * gate). Pure parts only: clean and cap the words, the R4 decision, the explorer guide text. The server parts (PII
 * scan, session value check, the state change) are in chat/actions.ts and engine/training.ts (hintTraining).
 *
 * PRIVACY (R2, R3): a hint is the user's own words after scanPii and after a check that no word run in it equals a
 * session value. It is never logged.
 */
import { ENUMS } from "@orchesh/shared";

/** Hints kept per run (the newest win). */
export const MAX_HINTS = 5;
/** Characters per hint. */
export const HINT_CHARS = 200;
/** Longest word run that is compared with the session values (a value of more words is not looked for). */
const GRAM_WORDS = 8;

/** One hint as the explorer sees it: one line, no control characters, at most HINT_CHARS. Empty -> null. */
export function cleanHint(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, HINT_CHARS).trim() : null;
}

/** The run's hints with `hint` added last: a repeat moves to the end, only the newest MAX_HINTS stay. */
export function addHint(hints: readonly string[] | undefined, hint: string): string[] {
  return [...(hints ?? []).filter((h) => h !== hint), hint].slice(-MAX_HINTS);
}

/** Explorer `guide` var: the hints first (so the guide's 4000-char cut never drops them), then the guide. */
export function guideWithHints(guide: string | undefined, hints: readonly string[] | undefined): string | undefined {
  if (!hints?.length) return guide;
  const block = `Hints from the user (newest last):\n${hints.map((h) => `- ${h}`).join("\n")}`;
  return guide ? `${block}\n\n${guide}` : block;
}

/** R4: a gate kind the user always does (LOGIN, OTP, CAPTCHA, PAYMENT, SUBMIT, ...). A hint never resumes it. */
export const isUserGate = (kind: string | null | undefined): boolean => !!kind && (ENUMS.gateKind as readonly string[]).includes(kind);

/**
 * May chat words resume this waiting run as a hint? Only a TRAINING run on a stuck hand-over (phase "stuck") with no
 * R4 gate open. Replay runs, gates, value asks, site rules, outside pages and field review: no.
 */
export function hintMayResume(r: { mode: string; phase: string | undefined; openGate: string | null }): boolean {
  return r.mode === "training" && r.phase === "stuck" && !isUserGate(r.openGate);
}

/**
 * True when a run of 1..GRAM_WORDS words of the hint is a session value (`isValue` checks one word run, e.g. by
 * bind hash). Such a hint is not kept (R2: the AI never sees a value).
 */
export function hintHasValue(hint: string, isValue: (words: string) => boolean): boolean {
  const words = hint.split(" ").filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= GRAM_WORDS && i + n <= words.length; n++) {
      if (isValue(words.slice(i, i + n).join(" "))) return true;
    }
  }
  return false;
}
