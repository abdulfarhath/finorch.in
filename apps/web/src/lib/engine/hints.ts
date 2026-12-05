/**
 * D-119 (changed 6 Dec 2026): a hint typed in the chat while a training run waits for the user's step (stuck, not a
 * gate). Pure parts only: clean and cap the words, the R4 decision, the explorer guide text. The server parts (PII
 * scan, session value check, the state change) are in chat/actions.ts and engine/training.ts (turnTraining).
 *
 * PRIVACY (R2, R3): a hint is the user's own words after scanPii and after a check that no word run in it equals a
 * session value that is not also in the order text (the order is the explorer's goal already). R1 (6 Dec 2026): it
 * also holds no secret-looking token (hintHasSecret) and the stuck page has no password / secret field (pageHasSecret).
 * It is never logged.
 */
import type { TrainingLoopState } from "@orchesh/db";
import { ENUMS } from "@orchesh/shared";

/** Hints kept per run (the newest win). */
export const MAX_HINTS = 5;
/** Characters per hint. */
export const HINT_CHARS = 200;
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
 * M3 C1: may chat words be NOTED as a hint on a training run that is working (no hand-over to resume)? The next
 * explorer call sees them in the guide. Only phases where the AI acts or waits for the site / a value; never on an R4
 * gate, a field review, a finishing run, or a replay run. A stuck step uses hintMayResume (the hint also resumes it).
 */
export function hintMayNote(r: { mode: string; phase: string | undefined; openGate: string | null }): boolean {
  return r.mode === "training" && ["explore", "rule", "away", "ask"].includes(r.phase ?? "") && !isUserGate(r.openGate);
}

/** One word or run with punctuation cut at each edge ("Kumar," -> "Kumar", `"Flat 4, MG Road".` -> "Flat 4, MG Road"). */
const cutEdges = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Words of a text for the order compare: lower case (like bindHash), split on spaces, punctuation cut at each edge. */
const orderWords = (s: string): string[] => s.toLowerCase().split(/\s+/).map(cutEdges).filter(Boolean);

/**
 * True when a run of words of the hint is a session value (`isValue` checks one text, by bind hash in turnTraining:
 * case and spaces do not count there). Such a hint is not kept (R2: the AI never sees a value).
 * R1 (6 Dec 2026): every run length is checked (a value is never longer than the hint, so an address of 12 words is
 * found too), and each run is tried three ways, so punctuation on either side does not hide a value: as typed
 * ("Flat 4, MG Road" stored with its comma), with punctuation cut at the run's two edges (`"Ravi Kumar",` ->
 * "Ravi Kumar") and with punctuation cut at each word's edges ("Ravi, Kumar." -> "Ravi Kumar"). Hashes only: the
 * stored values are never decrypted.
 * L1 (6 Dec 2026): a run that is also a run of whole words in `order` (the run's goal, which the explorer already sees)
 * does not count: "click on chinnu" for the order "message chinnu saying hi" is a hint. Case and edge punctuation
 * are ignored for this compare. A value that is not in the order still blocks the hint.
 */
export function hintHasValue(hint: string, isValue: (words: string) => boolean, order?: string | null): boolean {
  const words = hint.split(/\s+/).filter(Boolean);
  const cut = words.map(cutEdges);
  const inOrder = ` ${orderWords(order ?? "").join(" ")} `;
  const seen = (run: string[]) => {
    const w = orderWords(run.join(" "));
    return w.length > 0 && inOrder.includes(` ${w.join(" ")} `);
  };
  for (let i = 0; i < words.length; i++) {
    for (let j = i + 1; j <= words.length; j++) {
      const run = words.slice(i, j);
      const joined = run.join(" ");
      const tries = new Set([joined, cutEdges(joined), cut.slice(i, j).filter(Boolean).join(" ")]);
      tries.delete("");
      if ([...tries].some(isValue) && !seen(run)) return true;
    }
  }
  return false;
}

/** Words that name a secret: a token right after one of them is a secret ("pin 4321", "password: hunter"). */
const SECRET_WORD = /^(password|passwd|pwd|passcode|pin|mpin|tpin|upi ?pin|otp|secret)$/;
/** Words after "password is" that describe the field, not a secret ("the password is wrong"). */
const NOT_SECRET = new Set([
  "wrong", "incorrect", "invalid", "expired", "required", "needed", "mandatory", "empty", "blank", "missing", "not",
  "sent", "saved", "hidden", "shown", "correct", "same", "case", "field", "box", "below", "above", "here", "there",
  "the", "a", "an", "my", "your", "in", "on", "at", "for", "already", "too", "also", "asked", "entered", "typed",
  "filled", "ok", "fine", "done", "changed", "reset", "different", "long", "short",
]);
const SEPARATOR = new Set(["is", "was", ":", "=", "-"]);
/** A token mixing letters, digits and a symbol other than plain text punctuation ("Tiger@123", "ab#12cd"). */
const mixedToken = (t: string) => t.length >= 6 && /\p{L}/u.test(t) && /\p{N}/u.test(t) && /[^\p{L}\p{N}.,:;'"()/-]/u.test(t);

/**
 * R1 (6 Dec 2026): true when the hint holds a secret-looking token. scanPii has no password pattern, so
 * "password is Tiger@123" passed before. Refused: a secret word (password, pwd, pin, otp, ...) followed by a token
 * with a digit or a symbol, or followed by "is" / ":" / "=" and any word that does not describe the field; and any
 * token that mixes letters, digits and a symbol.
 */
export function hintHasSecret(hint: string): boolean {
  const raw = hint.toLowerCase().split(/\s+/).filter(Boolean);
  // "pwd=abc" / "password:abc" -> "pwd", "=", "abc"
  const toks = raw.flatMap((t) => {
    const m = /^([\p{L}]+)([:=])(.*)$/u.exec(t);
    return m ? [m[1]!, m[2]!, ...(m[3] ? [m[3]] : [])] : t.endsWith(":") && t.length > 1 ? [t.slice(0, -1), ":"] : [t];
  });
  if (toks.some((t) => mixedToken(cutEdges(t)))) return true;
  for (let i = 0; i < toks.length; i++) {
    const two = i + 1 < toks.length ? `${cutEdges(toks[i]!)} ${cutEdges(toks[i + 1]!)}` : "";
    const word = SECRET_WORD.test(two) ? (i++, two) : cutEdges(toks[i]!);
    if (!SECRET_WORD.test(word)) continue;
    let j = i + 1;
    const sep = j < toks.length && SEPARATOR.has(toks[j]!);
    if (sep) j++;
    const next = j < toks.length ? cutEdges(toks[j]!) : "";
    if (!next) continue;
    if (/[\p{N}]/u.test(next) || /[^\p{L}\p{N}]/u.test(next)) return true;
    if (sep && !NOT_SECRET.has(next)) return true;
  }
  return false;
}

/** R1: the page holds a password / secret field (snapshot `secret`). A hint is then not taken. No page known: false. */
export const pageHasSecret = (snap: { els: readonly { secret?: boolean }[] } | undefined): boolean => !!snap?.els.some((e) => e.secret);

/**
 * The state change of a hint that was taken (turnTraining runs it under the run lock). Only on a stuck step: the hint
 * is added, tries and the loop guards reset, the phase goes back to "explore", and `lastError` (it starts with the
 * quoted intent, so lastIntent reads it back if the AI is stuck again) tells the explorer to try with the hint.
 * R7 (6 Dec 2026): a step the user recorded that waits for its after-snapshot (`manual`) is kept, with the stuck
 * intent it uses; before, the hint dropped it silently. The next snapshot saves it (manualChecked). False: not stuck.
 */
export function takeHint(tr: TrainingLoopState, hint: string): boolean {
  if (tr.phase !== "stuck") return false;
  const intent = tr.stuck?.intent ?? "the step";
  tr.hints = addHint(tr.hints, hint);
  tr.ruleAsk = hint; // M8 F5: offered as a rule only when the next step works (ruleAskDue)
  tr.phase = "explore";
  if (!tr.manual) tr.stuck = undefined;
  tr.tries = 0;
  tr.idle = undefined;
  tr.recent = [];
  tr.repeatWarnedAt = undefined;
  tr.lastError = `"${intent.slice(0, 80)}": you could not do this. The user gave a hint for it (see "Hints from the user" in the guide). Try this step again with the hint.`;
  return true;
}

/**
 * M8 F5: the hint that un-stuck a step, once, when a step after it worked (the caller then asks "Keep this as a rule
 * for <host>?"). Cleared when read; a new stuck step clears it too (the hint did not help).
 */
export function ruleAskDue(tr: TrainingLoopState): string | undefined {
  const h = tr.ruleAsk;
  tr.ruleAsk = undefined;
  return h;
}
