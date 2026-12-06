/**
 * M5 D4: replay by intent. A NEW order the router sends to learning is first compared with the user's saved
 * subagents (goal + site); a good match offers "I know this one: <name>. [run it] [learn again]" instead of learning
 * again. Plain token overlap in code (the same tokens as the keyword router), not Postgres full-text: the saved list
 * is small and already read in code (D-hand1). Pure (no DB, no `@/` imports) so root `tsx --test` runs it.
 * The order text never leaves this function (no AI call).
 */
import { tokens } from "./orchestrator-keywords";

export interface IntentCandidate {
  subagentId: string;
  name: string;
  /** The order the subagent was learned from (its training run's goal); "" when unknown. */
  goal: string;
  examples: string[];
  keywords: string[];
  /** Hosts of the latest signed version (recipe domains). */
  sites: string[];
}

// shortcut: KNOWN_MIN / SITE_BONUS / MARGIN are hand-set on the cases in intent-match.test.ts — upgrade: tune on real orders that got [learn again]
/** Lowest score that offers the card. */
export const KNOWN_MIN = 0.6;
/** The order names the candidate's site ("… on whatsapp"). */
const SITE_BONUS = 0.15;
/** The best must beat the next by this much; else two saved ones fit and none is offered. */
export const MARGIN = 0.1;

/** Host words that do not name a site ("web" in web.whatsapp.com). */
const HOST_NOISE = new Set(["www", "web", "m", "app", "mail", "accounts", "services", "com", "in", "org", "net", "co", "gov", "nic", "io"]);
const HOST_RE = /\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?:\/\S*)?/gi;

/**
 * D-rev20: site names an order may use WITHOUT a dot ("on instagram"). With the site words of every candidate they
 * form the site vocabulary: an order that names a site the candidate does not use scores 0. Alias: the word the user
 * says -> the host word of its site.
 */
const SITE_NAMES = [
  "whatsapp", "instagram", "youtube", "gmail", "facebook", "twitter", "linkedin", "telegram", "amazon", "flipkart",
  "myntra", "outlook", "google", "zoho", "tally", "swiggy", "zomato", "netflix", "spotify", "github",
];
const SITE_ALIAS: Record<string, string> = { gmail: "google", outlook: "live" };

const siteWords = (sites: readonly string[]) =>
  new Set(sites.flatMap((h) => h.toLowerCase().split(".")).filter((w) => w.length > 1 && !HOST_NOISE.has(w)));
const sameHost = (a: string, b: string) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/**
 * CORE2-5 phase 2 (RN-1): the same task in other words. Each word maps to one canonical word ("send" = "message",
 * "hi" = "hello"); joining words ("saying") are dropped. Small and hand-made: only common order verbs and greetings.
 */
// shortcut: a hand-made word list — upgrade: learn the words from orders that were run with [run it] on "I know this one"
const SAME_WORD: Record<string, string> = {
  send: "message", text: "message", msg: "message", ping: "message", write: "message", dm: "message", tell: "message",
  hi: "hello", hey: "hello", hii: "hello", namaste: "hello", greet: "hello",
  watch: "play", listen: "play", find: "search", look: "search",
};
const JOIN_WORDS = new Set(["saying", "say", "says", "that", "as"]);
const canon = (toks: readonly string[]) => toks.filter((t) => !JOIN_WORDS.has(t)).map((t) => SAME_WORD[t] ?? t);

/** Dice overlap of two token sets (0..1). */
function dice(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (!a.size || !b.size) return 0;
  let n = 0;
  for (const t of a) if (b.has(t)) n++;
  return (2 * n) / (a.size + b.size);
}

/**
 * How well the order fits one saved subagent: the best overlap of the order's words with its goal, name or an
 * example (site words left out), plus SITE_BONUS when the order names its site. 0 when the order names a host the
 * subagent does not use.
 */
export function intentScore(order: string, c: IntentCandidate, vocab: ReadonlySet<string> = new Set(SITE_NAMES)): number {
  const hosts = [...order.matchAll(HOST_RE)].map((m) => m[1]!.toLowerCase());
  const sites = c.sites.map((s) => s.toLowerCase());
  if (hosts.length && !hosts.some((h) => sites.some((s) => sameHost(h, s)))) return 0;
  const words = siteWords(sites);
  for (const [say, host] of Object.entries(SITE_ALIAS)) if (words.has(host)) words.add(say); // "gmail" names mail.google.com
  const all = canon(tokens(order.replace(HOST_RE, " ")));
  // D-rev20: a site named without a dot ("on instagram") that this candidate does not use: not this skill.
  if (all.some((t) => vocab.has(t) && !words.has(t))) return 0;
  const own = new Set(all.filter((t) => !words.has(t)));
  if (!own.size) return 0;
  let best = 0;
  for (const p of [c.goal, c.name, ...c.examples, c.keywords.join(" ")]) {
    best = Math.max(best, dice(own, new Set(canon(tokens(p)).filter((t) => !words.has(t)))));
  }
  if (!best) return 0;
  const named = hosts.length > 0 || all.some((t) => words.has(t));
  return best + (named ? SITE_BONUS : 0);
}

/** The one saved subagent that clearly fits the order, or null (none fits, or two fit about as well). */
export function knownMatch<C extends IntentCandidate>(order: string, cands: readonly C[]): (C & { score: number }) | null {
  const vocab = siteVocab(cands);
  const scored = cands.map((c) => ({ ...c, score: intentScore(order, c, vocab) })).sort((x, y) => y.score - x.score);
  const [top, next] = scored;
  if (!top || top.score < KNOWN_MIN) return null;
  if (next && top.score - next.score < MARGIN) return null;
  return top;
}

/** D-rev20: the site words an order is checked against: the known site names plus every candidate's site words. */
export function siteVocab(cands: readonly IntentCandidate[]): Set<string> {
  return new Set([...SITE_NAMES, ...siteWords(cands.flatMap((c) => c.sites))]);
}
