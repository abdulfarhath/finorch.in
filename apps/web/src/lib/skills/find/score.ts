/**
 * FIND: the scores of layers 1 and 2 and the code's decision (hit, ask the user, or no answer). Pure. The numbers are
 * code (constants below), never the model's: the model only writes the description (layer 2) and, for layer 3, a pick
 * that code checks again (route-skill-check.ts).
 */
import { coverage, grams, words } from "./text";
import { isSlot, literalsOf, matchesExactly } from "./template";

/** A phrasing of the user's own (layer 1) answers when it covers the order at least this much. */
export const PHRASING_MIN = 0.85;
/** A description or example (layer 2) answers when it covers the order at least this much. */
export const DESCRIBED_MIN = 0.8;
/** Two skills whose best scores are closer than this are asked about (layer 4), never picked. */
export const MARGIN = 0.1;
/** Room a value takes in an order: each slot may stand for this many words. */
const SLOT_WORDS = 3;

export type Phrasing = { subagentId: string; template: string; fit: "same" | "extends" };
export type Described = { subagentId: string; description: string | null; examples: readonly string[] };
export type Scored = { subagentId: string; score: number; exact: boolean; layer: "phrasing" | "description" };

/** How much of the order the words of `text` explain: 1 when the order is no longer than the text plus room for its values. */
const room = (explained: number, orderWords: number) => (orderWords <= 0 ? 0 : Math.min(1, (explained + 1) / orderWords));

/** Layer 1: one phrasing against an order. Exact fit = 1. Else the share of the template's own words found in the order. */
export function scorePhrasing(order: string, p: Phrasing): { score: number; exact: boolean } {
  if (matchesExactly(p.template, order)) return { score: 1, exact: true };
  const toks = p.template.split(" ").filter(Boolean);
  const lit = literalsOf(toks);
  const slots = toks.filter(isSlot).length;
  const cov = coverage(grams(lit.join(" ")), grams(order));
  return { score: cov * room(lit.length + slots * SLOT_WORDS, words(order).length), exact: false };
}

/** Layer 2: a description line or an example against an order. The description counts a little less than an example. */
export function scoreDescribed(order: string, d: Described): number {
  const og = grams(order);
  const n = words(order).length;
  const one = (t: string) => coverage(grams(t), og) * room(words(t).length + SLOT_WORDS, n);
  const ex = d.examples.reduce((m, t) => Math.max(m, one(t)), 0);
  return Math.max(ex, d.description ? one(d.description) * 0.9 : 0);
}

export function scorePhrasings(order: string, ps: readonly Phrasing[]): Scored[] {
  const best = new Map<string, Scored>();
  for (const p of ps) {
    if (p.fit !== "same") continue; // an 'extends' phrasing asks for more than the skill does: the model reads it (layer 3)
    const s = scorePhrasing(order, p);
    const cur = best.get(p.subagentId);
    if (!cur || s.score > cur.score) best.set(p.subagentId, { subagentId: p.subagentId, ...s, layer: "phrasing" });
  }
  return [...best.values()];
}

export function scoreDescriptions(order: string, ds: readonly Described[]): Scored[] {
  return ds.map((d) => ({ subagentId: d.subagentId, score: scoreDescribed(order, d), exact: false, layer: "description" as const }));
}

export type Decision =
  | { kind: "hit"; top: Scored }
  | { kind: "ask"; top: Scored; second: Scored }
  | { kind: "none"; top?: Scored };

/**
 * Code decides. An exact template fit answers at once. Else the best skill answers when it reaches `min` and no other
 * skill with a score of `min` or more is within MARGIN of it (then the user is asked). Below `min`: no answer.
 */
export function decide(scored: readonly Scored[], min: number): Decision {
  const s = [...scored].sort((a, b) => b.score - a.score);
  const top = s[0];
  if (!top || top.score < min) return { kind: "none", ...(top ? { top } : {}) };
  if (top.exact && !s.some((x) => x !== top && x.exact)) return { kind: "hit", top };
  const second = s.find((x) => x !== top && x.score >= min && top.score - x.score < MARGIN);
  return second ? { kind: "ask", top, second } : { kind: "hit", top };
}
