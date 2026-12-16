/**
 * D-research1 (web research before a learning run): the pure privacy and safety checks. No DB, no model, tested.
 *
 *  - researchTemplate: the order as a TEMPLATE, every value of the run replaced by its name ("send {message} to {contact}").
 *  - queryLeaks: the refusal check on what would go to the web search and the model: any run of words that is a value
 *    the user holds (bind hash, like hints.ts hintHasValue, with NO order exemption), the user's own name or email, or
 *    a value shape (email, long number, id-like word). A query that leaks is never sent.
 *  - cleanResearch: the model's answer as information only. A line that talks to the agent (the ai-proxy injection scan),
 *    holds a personal-data shape, a link or a value is dropped; the length is capped; sources are https addresses only
 *    and, when the API returned result pages, only those pages.
 */
import { flagInjection, scanPii } from "@orchesh/ai-proxy";
import { hintHasValue } from "../engine/hints";
import { templateIsClean, toTokens, type OrderValue } from "../skills/find/template";

/** A research task template: at most this many words / characters (an order longer than that is not researched). */
export const RESEARCH_TEMPLATE_MAX_WORDS = 60;
export const RESEARCH_TEMPLATE_MAX_CHARS = 400;
/** The plan the planner and the explorer get: lines, characters per line, characters in all. */
export const RESEARCH_MAX_STEPS = 8;
export const RESEARCH_STEP_CHARS = 160;
export const RESEARCH_MAX_CHARS = 1_200;
export const RESEARCH_MAX_SOURCES = 6;

/**
 * The order with every value replaced by its slot name, or null. `values`: each value the run holds with its name (the
 * order's own words for it are found by toTokens). `held`: every value text the run can use, for the clean check.
 * Null when the order is empty, too long, only slots, or a value (or an id-like word) is still in it (templateIsClean).
 */
export function researchTemplate(order: string, values: readonly OrderValue[], held: readonly string[]): string | null {
  const toks = toTokens(order.replace(/\s+/g, " ").trim(), values);
  const text = toks.join(" ");
  if (!toks.length || toks.length > RESEARCH_TEMPLATE_MAX_WORDS || text.length > RESEARCH_TEMPLATE_MAX_CHARS) return null;
  if (!toks.some((t) => !t.startsWith("{"))) return null;
  return templateIsClean(text, [...values.map((v) => v.quote), ...held]) ? text : null;
}

/** Value shapes that never go to the web: an email address, a number of 4+ digits, a word mixing letters and digits (6+). */
const SHAPE = /[^\s@]+@[^\s@]+\.[a-z]{2,}|\d{4,}|(?=\S*\d)(?=\S*\p{L})[\p{L}\p{N}]{6,}/iu;

/** Name words that are ordinary words of a task ("Demo User", "Test Owner"): never matched alone. */
const COMMON = new Set(["user", "demo", "test", "admin", "owner", "the", "and", "team", "account", "finorch"]);
const wordsLower = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** The words of the user's name and email that may never go out: the email, its local part, each name word of 3+ letters. */
export function personalWords(name: string | null | undefined, email: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const w of wordsLower(name ?? "")) if (w.length >= 3 && !COMMON.has(w)) out.add(w);
  const e = (email ?? "").trim().toLowerCase();
  if (e) {
    out.add(e);
    for (const w of wordsLower(e.split("@")[0] ?? "")) if (w.length >= 3 && !COMMON.has(w)) out.add(w);
  }
  return [...out];
}

/**
 * True when `text` holds something of the user's: a value shape, a value they hold anywhere (`isValue`, bind hash, every
 * run of words, like hints.ts hintHasValue but with NO order exemption), or a word of their name or email (`personal`,
 * from personalWords). Slot names ({contact}) are not words of the text.
 */
export function queryLeaks(text: string, isValue: (words: string) => boolean, personal: readonly string[]): boolean {
  const t = text.replace(/\{[a-z][a-z0-9_]*\}/g, " ");
  if (SHAPE.test(t)) return true;
  if (hintHasValue(t, isValue)) return true;
  const lower = t.toLowerCase();
  const words = new Set(wordsLower(t));
  return personal.some((p) => (p.includes("@") ? lower.includes(p) : words.has(p)));
}

/** The research answer as the tool gave it (zod-checked by call()). */
export interface ResearchAnswer { found: "yes" | "no"; steps: string[]; sources: string[] }

/** One plan line as it may enter a prompt: one line, no list marks, no control characters, capped. Empty -> null. */
export function cleanLine(raw: string): string | null {
  // eslint-disable-next-line no-control-regex
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:\d{1,2}[.)]|[-*•])\s*/, "").trim();
  return s ? s.slice(0, RESEARCH_STEP_CHARS).trim() : null;
}

const LINKISH = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|in|org|net|io|co|app|dev)\/\S/i;

/** A source address kept: https, no user name or password in it, short; null otherwise. */
export function cleanSource(raw: string): string | null {
  const t = raw.trim();
  if (t.length > 300 || !URL.canParse(t)) return null;
  const u = new URL(t);
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return u.href;
}

const sameUrl = (a: string, b: string) => a.replace(/\/+$/, "") === b.replace(/\/+$/, "");

/**
 * The answer as information only. Steps: cleaned, and DROPPED when a line talks to the agent (flagInjection), holds a
 * personal-data shape (scanPii), a link, a value shape or a value of the user (queryLeaks). At most RESEARCH_MAX_STEPS
 * lines and RESEARCH_MAX_CHARS in all. Sources: https only; when the API returned result pages (`seen`), only those.
 * `dropped`: lines taken out (a count for the log, never their text).
 */
export function cleanResearch(a: ResearchAnswer, seen: readonly string[], isValue: (words: string) => boolean, personal: readonly string[]): { steps: string[]; sources: string[]; dropped: number } {
  const steps: string[] = [];
  let dropped = 0;
  let chars = 0;
  for (const raw of a.found === "yes" ? a.steps : []) {
    const line = cleanLine(raw);
    if (!line) continue;
    if (flagInjection(line).flagged || scanPii([line]).length || LINKISH.test(line) || queryLeaks(line, isValue, personal)) { dropped++; continue; }
    if (steps.length >= RESEARCH_MAX_STEPS || chars + line.length > RESEARCH_MAX_CHARS) break;
    steps.push(line);
    chars += line.length;
  }
  const sources: string[] = [];
  for (const raw of a.sources) {
    const s = cleanSource(raw);
    if (!s || sources.includes(s) || (seen.length && !seen.some((x) => sameUrl(x, s)))) continue;
    sources.push(s);
    if (sources.length >= RESEARCH_MAX_SOURCES) break;
  }
  return { steps, sources, dropped };
}
