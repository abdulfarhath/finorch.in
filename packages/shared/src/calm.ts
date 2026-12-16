/**
 * Calm chat (owner, 15 Dec 2026: "whenever there is a problem it should show up the problem in a properly structured ui
 * and ux rather than just directly giving a big big text, it should communicate in a small way"). Pure functions, shared
 * by the app's chat (components/templates) and the extension side panel, so both say the same:
 *
 * - `problemOf`: a failure or stop (a stuck step, a page that did not change, a site that blocked the run, a bad key,
 *   a page that gave no answer …) as a small card: a one-line title, a one-line hint, "What I tried" (1-3 bullets),
 *   the next steps (the first is the main button) and the full words for "Details".
 * - `calmText`: a long plain answer as one short lead line and the rest for "Details".
 * - `answerChips`: the answer options of a question the chat asks ("WhatsApp or Telegram?", "Send it now?"), as chips.
 * - `stepView`: a compact step list (the last done steps, the one now, "+N done").
 *
 * Words only from CALM_TERMS (terms.ts). No value ever goes in: the inputs are card words, which are value-blind (R2/R3).
 */
import { CALM_TERMS as C } from "./terms.ts";

// ── problem card ────────────────────────────────────────────────────────────────────────────────────────────────

export type ProblemKind =
  | "stuck" | "no_change" | "blocked" | "bot_check" | "key" | "credit" | "limit" | "timeout" | "no_extension"
  | "page_changed" | "site_down" | "rule" | "integrity" | "connection" | "unknown";

/**
 * The next steps a problem card offers. `done` = the user did it (the card's existing continue); `retry` = try the
 * step again; `self` = the user does it in the tab (go to tab / take over); `stop` = stop the task (asks first);
 * `fix_key` / `settings` / `rules` = open Settings; `resume` = open the paused run.
 */
export type ProblemNext = "done" | "retry" | "self" | "stop" | "fix_key" | "settings" | "rules" | "resume";

export type Problem = {
  kind: ProblemKind;
  /** One line: what went wrong. */
  title: string;
  /** One short line: what the user does now (null: the buttons say it). */
  hint: string | null;
  /** "What I tried": 0-3 short bullets. */
  tried: string[];
  /** The buttons, the main one first. */
  next: ProblemNext[];
  /** The card's full words, for "Details". */
  details: string[];
};

export type ProblemInput = {
  /** All the words of the card (its lines, or the error message). */
  lines: readonly string[];
  /** Error card code (ErrorCode), when the card is an error card. */
  code?: string;
  /** The site's name for the words ("YouTube"); null: "the site". */
  site?: string | null;
  /** The step the card is about (0 or absent: not a step: a setup wait or a hold). */
  stepNo?: number | null;
  stepTitle?: string | null;
  retryCount?: number;
  /** Error card facts. */
  paused?: boolean;
  stopped?: boolean;
  canRetry?: boolean;
  /** The card belongs to a run (it can be stopped, taken over). Default true. */
  hasRun?: boolean;
  /** "turn": a card the run waits on (your_turn: `done` continues it); "error": an error card. Default "turn". */
  where?: "turn" | "error";
};

const CODE_KIND: Record<string, ProblemKind> = {
  KEY_FAILED: "key", NO_CREDIT: "credit", LIMIT_REACHED: "limit", RULE_STOP: "rule", SIGNATURE_INVALID: "integrity",
  CONNECTION_EXPIRED: "connection", PORTAL_DOWN: "site_down", TIMEOUT: "timeout", PAGE_CHANGED: "page_changed",
};

/** The kind of a problem, from the error code first, then from the card's own words. */
export function classifyProblem(text: string, code?: string): ProblemKind {
  // D-r15: a run that waits because the AI account has no credit (its SETUP wait has code KEY_FAILED): never "fix key".
  if (/\bno credit left\b|\bcredit balance\b/i.test(text)) return "credit";
  const byCode = code ? CODE_KIND[code] : undefined;
  if (byCode && byCode !== "page_changed" && byCode !== "timeout") return byCode;
  const t = text.toLowerCase();
  if (/\bapi key\b|\bkey (failed|did not work|is not valid)/.test(t)) return "key";
  if (/token limit|monthly limit|limit (is )?reached/.test(t)) return "limit";
  if (/site rule/.test(t)) return "rule";
  if (/integrity check|failed (their|its) check/.test(t)) return "integrity";
  if (/captcha|not a (ro)?bot|human check|bot check|are you human|verify (that )?you are/.test(t)) return "bot_check";
  if (/extension did not answer|extension is on/.test(t)) return "no_extension";
  if (/refus|blocked|not allowed|could not open/.test(t)) return "blocked";
  if (/did not change|changed nothing|no change/.test(t)) return "no_change";
  if (/gave no answer|did not answer|did not load|timed? ?out|nothing happened for/.test(t)) return "timeout";
  if (/\btried\b.*\b\d+ times|could not do|\bstuck\b|without finishing|no step was done/.test(t)) return "stuck";
  return byCode ?? "unknown";
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
/** A step's own words for a title or a bullet: no quotes, no end stop, at most `n` characters. */
const what = (s: string | undefined | null, n = 36) => clip((s ?? "").replace(/["“”]/g, "").replace(/[\s.:;,]+$/, "").trim(), n);

/** "What I tried": the counts and step names the card's words hold (code-made lines, NEVER_STUCK_TERMS). */
export function triedOf(text: string, o: { stepNo?: number | null; stepTitle?: string | null; retryCount?: number } = {}): string[] {
  const out: string[] = [];
  const add = (s: string) => { if (s && !out.includes(s) && out.length < 3) out.push(s); };
  let m: RegExpExecArray | null;
  if ((m = /tried "([^"]{1,200})" (\d+) times/i.exec(text))) add(C.triedLine.times(what(m[1]), Number(m[2])));
  if ((m = /(\d+) actions in a row changed nothing\. Last: "([^"]{1,200})"/i.exec(text))) {
    add(C.triedLine.inARow(Number(m[1])));
    add(C.triedLine.last(what(m[2])));
  }
  if ((m = /refused (\d+) actions/i.exec(text))) add(C.triedLine.refused(Number(m[1])));
  if ((m = /watched the page for (\d+) minutes?/i.exec(text))) add(C.triedLine.watched(Number(m[1])));
  if ((m = /nothing happened for (\d+) minutes?/i.exec(text))) add(C.triedLine.waited(Number(m[1])));
  if ((m = /no step was done in (\d+) minutes?\. Last: "([^"]{1,200})"/i.exec(text))) {
    add(C.triedLine.waited(Number(m[1])));
    add(C.triedLine.last(what(m[2])));
  }
  if ((m = /stopped after (\d+) actions/i.exec(text))) add(C.triedLine.actions(Number(m[1])));
  // step-saver.ts: "tried a pointer click, a click on the element and the Enter key"
  if (/pointer click/i.test(text)) add(C.triedLine.pointer);
  if (/click on the element/i.test(text)) add(C.triedLine.element);
  if (/enter key/i.test(text)) add(C.triedLine.enter);
  if (!out.length && (m = /could not do(?: step \d+)?(?: \(([^)]{1,200})\)|: ([^.\n]{1,200}))/i.exec(text))) add(C.triedLine.step(what(m[1] ?? m[2])));
  if (!out.length && o.stepNo && o.stepNo > 0 && o.stepTitle) add(C.triedLine.stepNo(o.stepNo, what(o.stepTitle)));
  if (o.retryCount && o.retryCount > 0) add(C.triedLine.tries(o.retryCount));
  return out;
}

/** The step a stuck card is about, for its title ("Stuck on “Open the first video”"). */
function stuckWhat(text: string, stepTitle?: string | null): string {
  const m = /tried "([^"]{1,200})"/i.exec(text) ?? /Last: "([^"]{1,200})"/i.exec(text)
    ?? /could not do(?: step \d+)? \(([^)]{1,200})\)/i.exec(text) ?? /could not do: ([^.\n]{1,200})/i.exec(text);
  return what(m?.[1] ?? stepTitle ?? "");
}

function titleOf(kind: ProblemKind, text: string, i: ProblemInput): string {
  const site = i.site || "the site";
  switch (kind) {
    case "stuck": return C.title.stuck(stuckWhat(text, i.stepTitle));
    case "blocked": return C.title.blocked(site);
    case "bot_check": return C.title.bot_check(site.replace(/^the /, "The "));
    case "site_down": return C.title.site_down(site.replace(/^the /, "The "));
    case "unknown": return i.paused ? C.title.paused : C.title.unknown;
    default: return C.title[kind] satisfies string;
  }
}

function hintOf(kind: ProblemKind, i: ProblemInput): string | null {
  const site = (i.site || "site").replace(/^the /, "");
  if (kind === "credit") return C.hint.credit; // D-r15: the one thing that helps, also on an error card
  if (i.where === "error") return null;
  switch (kind) {
    case "key": return C.hint.key;
    case "limit": return C.hint.limit;
    case "rule": return C.hint.rule;
    case "no_extension": return C.hint.no_extension;
    case "bot_check": return C.hint.bot_check(site);
    case "timeout": return C.hint.reload(site);
    case "integrity":
    case "connection": return C.hint.fix;
    default: return C.hint.self(site);
  }
}

function nextOf(kind: ProblemKind, i: ProblemInput): ProblemNext[] {
  const run = i.hasRun !== false;
  const stop: ProblemNext[] = run && !i.stopped ? ["stop"] : [];
  if (i.where === "error") {
    // The error card's own rules (M4 W2): the key fix, else resume a paused run, else try again; one main button.
    // D-r15: no credit: nothing in FINORCH fixes it, so no key fix and no retry button (waiting does not help).
    if (kind === "credit") return [...(run && i.paused ? ["resume" as const] : []), ...stop];
    const main: ProblemNext[] = kind === "key" || i.code === "KEY_FAILED" ? ["fix_key"]
      : run && i.paused ? ["resume"]
      : run && i.canRetry ? ["retry"] : [];
    const more: ProblemNext[] = [
      ...(i.code === "RULE_STOP" ? ["rules" as const] : []),
      ...(run && i.canRetry && !i.paused && main[0] !== "retry" ? ["retry" as const] : []),
      ...(run ? ["self" as const] : []),
    ];
    return [...main, ...more, ...stop];
  }
  // A card the run waits on. Step 0 (a setup wait or a hold): `done` is "try again" (the run checks and goes on).
  const step = (i.stepNo ?? 0) > 0;
  switch (kind) {
    case "key": return ["fix_key", "retry", ...stop];
    case "credit": return ["done", ...stop]; // D-r15: done = "I added credit": the run looks again
    case "limit": return ["settings", "retry", ...stop];
    case "rule": return ["rules", "retry", ...stop];
    case "bot_check": return ["done", "self", ...stop];
    case "no_extension":
    case "integrity":
    case "connection": return ["retry", ...stop];
    default: return step ? ["done", "retry", "self", ...stop] : ["retry", "self", ...stop];
  }
}

/** A failure or stop as a small structured card. */
export function problemOf(i: ProblemInput): Problem {
  const details = i.lines.map((l) => l.trim()).filter(Boolean);
  const text = details.join(" ");
  const kind = classifyProblem(text, i.code);
  return {
    kind,
    title: titleOf(kind, text, i),
    hint: hintOf(kind, i),
    tried: triedOf(text, i),
    next: nextOf(kind, i),
    details,
  };
}

// ── short answers ───────────────────────────────────────────────────────────────────────────────────────────────

/** Sentences of one plain paragraph (a stop, then a space and a capital, quote or bracket). */
export function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z“"(])/).map((s) => s.trim()).filter(Boolean);
}

/** Longer than this (characters), a plain answer of 2+ sentences shows its first line and "Details". */
export const CALM_MAX = 110;

/**
 * A long plain answer as a short lead and the rest. Only one plain paragraph is split (a list, a table, a heading or a
 * second paragraph stays as it is). A question stays in the lead, so the user always sees what is asked.
 */
export function calmText(markdown: string): { lead: string; rest: string | null } {
  const md = markdown.trim();
  if (md.length <= CALM_MAX || /\n\s*\n|^\s*([-*•|#]|\d+[.)])\s/m.test(md)) return { lead: md, rest: null };
  const all = sentences(md.replace(/\s*\n\s*/g, " "));
  if (all.length < 2) return { lead: md, rest: null };
  const lastQ = all.findLastIndex((s) => s.endsWith("?"));
  const keep = new Set([0, ...(lastQ > 0 ? [lastQ] : [])]);
  const lead = all.filter((_, k) => keep.has(k)).join(" ");
  const rest = all.filter((_, k) => !keep.has(k)).join(" ");
  return rest ? { lead, rest } : { lead: md, rest: null };
}

// ── answer chips ────────────────────────────────────────────────────────────────────────────────────────────────

const CHIP_MAX = 4;
const CHIP_LEN = 40;
const YES_NO = /^(should|shall|do|does|did|can|could|will|would|is|are|was|were|may|ok|okay|want)\b/i;
const OPTION_VERB = /\b(?:use|mean|pick|choose|open|prefer|want|try|message|send (?:it )?to|search(?: for)?|play)\s+(.+)$/i;

const plain = (s: string) => s.replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
const tidy = (s: string) => plain(s).replace(/^(the|a|an)\s+/i, "").replace(/[\s.,;:!?]+$/, "").replace(/^["“](.*)["”]$/, "$1").trim();
const upper = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

function optionsOf(list: string): string[] | null {
  const parts = list.split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(tidy).filter(Boolean);
  if (parts.length < 2 || parts.length > CHIP_MAX) return null;
  if (parts.some((p) => p.length > CHIP_LEN || p.split(" ").length > 5)) return null;
  return parts.map(upper);
}

/**
 * The answers of a question the chat asks, as chips (each sends its words as the user's message; typing still works).
 * - a list under a question line ("Which contact?" then "- Chinnu", "- Chinnu work"): its items (2-4);
 * - a question with options ("Which app: WhatsApp or Telegram?", "Should I use Gmail or Outlook?"): the options;
 * - a yes / no question ("Should I send it now?"): Yes, No.
 * Anything else (no question, a table, more than 4 options, long options): none.
 */
export function answerChips(markdown: string): string[] {
  const md = markdown.trim();
  if (!md || /^\s*\|/m.test(md)) return [];
  const lines = md.split("\n").map((l) => l.trim()).filter(Boolean);
  const q = lines.findLastIndex((l) => plain(l).endsWith("?"));
  if (q < 0) return [];
  const items = lines.slice(q + 1);
  if (items.length) {
    const opts = items.map((l) => /^(?:[-*•]|\d+[.)])\s+(.+)$/.exec(l)?.[1]);
    if (opts.some((o) => o === undefined) || opts.length < 2 || opts.length > CHIP_MAX) return [];
    const words = opts.map((o) => upper(tidy(o!)));
    return words.every((w) => w && w.length <= CHIP_LEN) ? [...new Set(words)] : [];
  }
  const question = sentences(plain(lines[q]!)).at(-1) ?? "";
  const body = question.replace(/\?$/, "");
  const colon = /:\s*(.+)$/.exec(body);
  if (colon) return optionsOf(colon[1]!) ?? [];
  if (/\bor\b/i.test(body)) {
    const v = OPTION_VERB.exec(body);
    if (v) return optionsOf(v[1]!) ?? [];
    if (body.split(" ").length <= 8 && !YES_NO.test(body)) return optionsOf(body) ?? [];
    return [];
  }
  return YES_NO.test(body) ? ["Yes", "No"] : [];
}

// ── compact step list ───────────────────────────────────────────────────────────────────────────────────────────

export type StepState = "done" | "now" | "you" | "fail" | "todo";
export type StepItem = { text: string; state: StepState };

/**
 * The step list in a few lines: the last `keepDone` done steps, every step now, yours or failed, and the next `keepTodo`
 * steps to do. `hiddenDone` counts the done steps above ("+3 done").
 */
export function stepView(steps: readonly StepItem[], o: { keepDone?: number; keepTodo?: number } = {}): {
  items: StepItem[]; hiddenDone: number; done: number; total: number;
} {
  const keepDone = o.keepDone ?? 2;
  const keepTodo = o.keepTodo ?? 1;
  const doneIdx = steps.flatMap((s, k) => (s.state === "done" ? [k] : []));
  const shownDone = new Set(doneIdx.slice(-keepDone));
  let todo = 0;
  const items = steps.filter((s, k) => {
    if (s.state === "done") return shownDone.has(k);
    if (s.state === "todo") return todo++ < keepTodo;
    return true;
  });
  return { items, hiddenDone: doneIdx.length - shownDone.size, done: doneIdx.length, total: steps.length };
}
