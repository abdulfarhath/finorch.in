/**
 * D-119 (changed 6 Dec 2026; M10 I3: every live state, D-hands1): a hint typed in the chat while a training run is
 * live. A stuck step resumes with it; any other live state keeps it for the rest of the run. Pure parts only: clean and cap the words, the R4 decision, the explorer guide text. The server parts (PII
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

/**
 * M10 I3: the heading of the user's guidance in the explorer guide. The newest line is the user's latest instruction
 * and outranks the explorer's own plan (the explorer prompt says so too).
 */
export const GUIDANCE_HEADING =
  "The user's guidance for this run (newest last). The LAST line is the user's latest instruction: it outranks your own plan and the earlier lines; follow it from this step on:";

/** Explorer `guide` var: the hints first (so the guide's 4000-char cut never drops them), then the guide. */
export function guideWithHints(guide: string | undefined, hints: readonly string[] | undefined): string | undefined {
  if (!hints?.length) return guide;
  const block = `${GUIDANCE_HEADING}\n${hints.map((h) => `- ${h}`).join("\n")}`;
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

/** Run statuses in which the user may still steer the run. */
const LIVE_STATUSES = new Set(["queued", "running", "waiting_human", "paused", "ready_to_submit", "needs_repair"]);
/** Training phases with an explorer call still to come. */
const STEER_PHASES = new Set(["explore", "ask", "stuck", "gate", "rule", "away", "review"]);

/**
 * M10 I3 (D-hands1, replaces M3 C1 `hintMayNote`): what chat guidance does to a run, in every live state.
 * "resume": a stuck step with no R4 gate takes it as a hint and goes on (as before). "keep": every other live state of
 * a training run (working, waiting at a gate or a field review, waiting for a value or a site rule, on an outside page,
 * paused): the words are kept for the rest of the run and the next explorer call uses them. An R4 gate is never ended
 * by words. "no": the run ended, is finishing, or is a replay / prepare run (no explorer to tell).
 */
export type SteerWay = "resume" | "reopen" | "keep" | "no";
export function steerWay(r: { mode: string; status: string; phase: string | undefined; openGate: string | null }): SteerWay {
  if (r.mode !== "training" || !LIVE_STATUSES.has(r.status) || !STEER_PHASES.has(r.phase ?? "")) return "no";
  // Owner 6 Dec 2026 ("type it again" did nothing): the field check before the final submit is not a gate yet (no
  // gate row; the user has submitted nothing), so the user's words send the run back to work with them.
  if (r.phase === "review" && r.status === "ready_to_submit" && !isUserGate(r.openGate)) return "reopen";
  return r.status !== "paused" && hintMayResume(r) ? "resume" : "keep";
}

/** Where a kept hint waits: the run works now, waits for the user, or is paused. */
export type SteerState = "running" | "waiting" | "paused";
export const steerState = (status: string): SteerState =>
  status === "paused" ? "paused" : status === "running" || status === "queued" ? "running" : "waiting";

/** The chat reply when guidance was kept (the brain lane may answer in its own words instead). */
export function steerWords(state: SteerState): string {
  if (state === "paused") return "Got it. I will use this when you resume.";
  if (state === "waiting") return "Got it. I will use this after your step.";
  return "Got it. I will use this from the next step.";
}

/**
 * M10 I3: the state change of guidance that is kept (not a stuck step). The hint is added (newest last); it is offered
 * as a rule once a step sent AFTER it works (`ruleAskFrom` = acts sent so far, I6). While the run explores, the try
 * and idle counters start again (new guidance = a fresh budget). Gates, reviews and asks are not touched.
 */
export function keepHint(tr: TrainingLoopState, hint: string): void {
  tr.hints = addHint(tr.hints, hint);
  tr.ruleAsk = hint;
  tr.ruleAskFrom = tr.acts;
  if (tr.phase === "explore") {
    tr.tries = 0;
    tr.idle = undefined;
  }
}

/**
 * M10 I3: on a page with a password / secret field (a login gate) a message of one or two words is not taken: it may
 * be the password typed into the chat by mistake. A sentence of guidance is (after hintHasSecret / hintHasValue).
 */
export const hintOkOnSecretPage = (hint: string): boolean => hint.split(/\s+/).filter(Boolean).length >= 3;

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

/**
 * D-choices R4 (incident 01a25e4a: "click on private" was refused because "private" was the saved answer, and nothing
 * was said): a hint that holds a saved value is used with the value's NAME in its place ("click on session.visibility"),
 * never refused. The longest run of words that is a value (any of the three ways `hintHasValue` tries) is replaced by
 * `nameOf(run)` (the value's `session.` name) or, for a value with no name of this run, by "[a saved value]". A run that
 * is also words of the order stays (the explorer already sees the order). R2: the result holds no value.
 */
export function hintWithNames(hint: string, isValue: (words: string) => boolean, nameOf: (words: string) => string | undefined, order?: string | null): string {
  const words = hint.split(/\s+/).filter(Boolean);
  const cut = words.map(cutEdges);
  const inOrder = ` ${orderWords(order ?? "").join(" ")} `;
  const seen = (run: string[]) => {
    const w = orderWords(run.join(" "));
    return w.length > 0 && inOrder.includes(` ${w.join(" ")} `);
  };
  const out: string[] = [];
  for (let i = 0; i < words.length;) {
    let hit: { j: number; as: string } | undefined;
    for (let j = words.length; j > i && !hit; j--) {
      const run = words.slice(i, j);
      if (seen(run)) continue;
      const joined = run.join(" ");
      for (const t of [joined, cutEdges(joined), cut.slice(i, j).filter(Boolean).join(" ")]) {
        if (!t || !isValue(t)) continue;
        const name = nameOf(t);
        const tag = name && /^session\.[a-z0-9_]+$/.test(name) ? name : "[a saved value]";
        // Edge punctuation of the run stays ("private," -> "session.visibility,").
        const lead = /^[^\p{L}\p{N}]*/u.exec(joined)?.[0] ?? "";
        const tail = /[^\p{L}\p{N}]*$/u.exec(joined)?.[0] ?? "";
        hit = { j, as: `${lead}${tag}${tail}` };
        break;
      }
    }
    if (hit) { out.push(hit.as); i = hit.j; } else { out.push(words[i]!); i += 1; }
  }
  return out.join(" ");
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
 * G4 (D-146): secret shapes found in the whole text (case as typed). Own code; the idea (catch pasted codes, keys
 * and tokens before they are kept) is from Skyvern's raw-secret safety, no code taken.
 */
const SECRET_SHAPES: readonly RegExp[] = [
  // OTP / verification code: 4-8 digits after "otp", "one time password", "<kind> code", or "code is / : / =".
  /(?<![\p{L}\p{N}])(?:otp|one[- ]time (?:password|code|pin)|(?:verification|security|login|auth(?:entication)?|sms|access|confirmation|secret) code)\s*(?:is|was|[:=-])?\s*\d{4,8}(?!\p{N})/iu,
  /(?<![\p{L}\p{N}])code\s*(?:is|was|[:=])\s*\d{4,8}(?!\p{N})/iu,
  // API keys with a known prefix (Anthropic, OpenAI, GitHub, Slack, AWS, Google).
  /(?<![A-Za-z0-9])(?:sk-ant-[A-Za-z0-9_-]{8,}|sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})/,
  // "Bearer <token>": the token holds a digit, so "bearer authentication" is not one.
  /(?<![\p{L}])bearer\s+(?=[A-Za-z0-9._~+/-]*\d)[A-Za-z0-9._~+/-]{8,}=*/iu,
];

/**
 * A long token (32+ characters of base64 / hex / base64url) that holds a letter and a digit and looks random:
 * all hex, or upper and lower case mixed. A lower-case word run such as "step-1-click-the-login-button-then" is not.
 * "/" is left out, so a URL path is never one long token. A UUID (row id, as scan.ts MACHINE_IDS) is not one either.
 */
const LONG_TOKEN = /(?<![A-Za-z0-9+_=-])[A-Za-z0-9+_-]{32,}={0,2}(?![A-Za-z0-9+_=-])/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const randomToken = (t: string) =>
  !UUID.test(t) && /\d/.test(t) && /[A-Za-z]/.test(t) && (/^[0-9a-f]+$/i.test(t.replace(/[-_]/g, "")) || (/[a-z]/.test(t) && /[A-Z]/.test(t)));

/**
 * D-secret1: a value NAME (`session.<snake_case>`, `file.<snake_case>`: SESSION_VALUE_RE / SESSION_FILE_RE in
 * packages/shared value-names.ts) is a reference the AI may write (R2), never a secret. It stands alone: start, space or
 * plain punctuation before it; end, space or plain punctuation after it. "session.mail_1Tiger@123" is not one.
 */
const VALUE_NAME = /(?<=^|[\s,;:'"()[\]{}<>=])(?:session|file)\.[a-z][a-z0-9_]{0,59}(?=$|[\s.,;:!?'"()[\]{}<>])/g;

/**
 * R1 (6 Dec 2026): true when the hint holds a secret-looking token. scanPii has no password pattern, so
 * "password is Tiger@123" passed before. Refused: a secret word (password, pwd, pin, otp, ...) followed by a token
 * with a digit or a symbol, or followed by "is" / ":" / "=" and any word that does not describe the field; and any
 * token that mixes letters, digits and a symbol.
 * G4 (D-146): also an OTP / verification code ("otp is 123456", "code: 4821"), an API key or token ("sk-ant-…",
 * "sk-…", "ghp_…", "Bearer …") and a long random-looking base64 / hex token (32+ characters).
 * D-secret1: a value name (`session.mail_1`, also inside JSON such as `{"to":"session.mail_1"}`) is not a mixed token
 * and is not the secret after a secret word ("password is session.password_x" names the vault value). The shape and
 * long-token checks still run on the text as typed, so a real secret next to a name is still caught.
 */
export function hintHasSecret(hint: string): boolean {
  if (SECRET_SHAPES.some((re) => re.test(hint))) return true;
  for (const m of hint.matchAll(LONG_TOKEN)) if (randomToken(m[0].replace(/=+$/, ""))) return true;
  // Each value name becomes its own word, so the JSON quotes and braces around it are separate words.
  // A name counts only as typed (lower case), so "session.Abc1_x" is still checked as a word.
  const names = new Set(hint.match(VALUE_NAME) ?? []);
  const raw = hint.replace(VALUE_NAME, " $& ").toLowerCase().split(/\s+/).filter(Boolean);
  // "pwd=abc" / "password:abc" -> "pwd", "=", "abc"
  const toks = raw.flatMap((t) => {
    const m = /^([\p{L}]+)([:=])(.*)$/u.exec(t);
    return m ? [m[1]!, m[2]!, ...(m[3] ? [m[3]] : [])] : t.endsWith(":") && t.length > 1 ? [t.slice(0, -1), ":"] : [t];
  });
  const isName = (t: string) => names.has(t);
  if (toks.some((t) => !isName(t) && mixedToken(cutEdges(t)))) return true;
  for (let i = 0; i < toks.length; i++) {
    const two = i + 1 < toks.length ? `${cutEdges(toks[i]!)} ${cutEdges(toks[i + 1]!)}` : "";
    const word = SECRET_WORD.test(two) ? (i++, two) : cutEdges(toks[i]!);
    if (!SECRET_WORD.test(word)) continue;
    let j = i + 1;
    const sep = j < toks.length && SEPARATOR.has(toks[j]!);
    if (sep) j++;
    const next = j < toks.length ? cutEdges(toks[j]!) : "";
    if (!next || isName(toks[j]!)) continue;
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
  tr.ruleAskFrom = tr.acts;
  tr.phase = "explore";
  if (!tr.manual) tr.stuck = undefined;
  tr.tries = 0;
  tr.idle = undefined;
  tr.recent = [];
  tr.repeatWarnedAt = undefined;
  tr.lastError = `"${intent.slice(0, 80)}": you could not do this. The user gave a hint for it (the last line of "The user's guidance" in the guide). Try this step again with the hint.`;
  return true;
}

/**
 * Owner 6 Dec 2026: the user's words at the field check before the final submit ("type it again", "you did not type
 * anything", "search first"). The check is left, the run explores again with the words as the last guidance line;
 * the loop guard forgets the acts so the same TYPE may run again. The SUBMIT gate opens again at the end.
 */
export function reopenHint(tr: TrainingLoopState, hint: string, o: { atGate?: boolean } = {}): boolean {
  // D-rev22 (1): `atGate`: a redo at the "Click Send?" wait (phase gate, SUBMIT) reopens the step the same way.
  if (tr.phase !== "review" && !(o.atGate && tr.phase === "gate" && tr.gate?.kind === "SUBMIT")) return false;
  tr.hints = addHint(tr.hints, hint);
  tr.ruleAsk = hint;
  tr.ruleAskFrom = tr.acts;
  tr.phase = "explore";
  tr.gate = undefined;
  tr.tries = 0;
  tr.idle = undefined;
  tr.recent = [];
  tr.repeatWarnedAt = undefined;
  tr.lastError = "The user stopped you before the final step and said what to fix (the last line of \"The user's guidance\"). Look at the page again: what you typed may not be in the box. Do it again with the guidance, then stop before the final send.";
  return true;
}

/** Hints already offered as a rule in this run (I6: kept, forgotten or unanswered, never asked again). */
const MAX_ASKED = 20;

/**
 * M8 F5: the hint that un-stuck a step, once, when a step after it worked (the caller then asks "Keep this as a rule
 * for <host>?"). Cleared when read; a new stuck step clears it too (the hint did not help).
 * M10 I6: `actNo` = the number of the act whose step was just saved (`a7` -> 7): an act sent before the hint was kept
 * (`ruleAskFrom`) did not use it, so the question waits for a later one. A hint already asked in this run (the user
 * said keep or forget) is never asked again.
 */
export function ruleAskDue(tr: TrainingLoopState, actNo?: number): string | undefined {
  const h = tr.ruleAsk;
  if (!h) return undefined;
  if (actNo !== undefined && tr.ruleAskFrom !== undefined && actNo <= tr.ruleAskFrom) return undefined;
  tr.ruleAsk = undefined;
  tr.ruleAskFrom = undefined;
  if (tr.ruleAsked?.includes(h)) return undefined;
  tr.ruleAsked = [...(tr.ruleAsked ?? []), h].slice(-MAX_ASKED);
  return h;
}

/**
 * Owner 9 Dec: the chat words for what code did with a correction of the order's values ("Contact is now “chinnu”. I redo
 * type Contact in Search."). Code's own fact, so the reply never promises a change code did not make. "": nothing in the
 * correction named a value (the brain's own words stand).
 */
export function correctedWords(c: { changed: readonly { label: string; quote: string }[]; same: readonly { label: string; quote: string }[]; redone: readonly string[] }): string {
  if (c.changed.length) {
    const is = c.changed.map((x) => `${x.label} is now “${x.quote}”.`).join(" ");
    return c.redone.length ? `${is} I redo: ${c.redone.join("; ")}.` : is;
  }
  if (c.same.length) return `No value changed: ${c.same.map((x) => `${x.label} is already “${x.quote}”`).join(", ")}.`;
  return "";
}

/** The reply of "is it done?" / a done press while no step is ready to close: code's own words from the run's status (9 Dec). */
export const STILL_WORKING_WORDS = "I am on this step now. I check the page when it is done.";
export function stillWorkingWords(r: { status: string; phase?: string }): string {
  if (r.status === "running" || r.status === "queued") return STILL_WORKING_WORDS;
  if (r.status === "paused") return "The task is paused. Press resume to go on.";
  if (r.phase === "away") return "I am not working now: the tab is on another site. Finish what that page asks, or tell me it is fine to go on.";
  return "I am not working now: the task waits for you. Do what the card above asks, then I go on.";
}
