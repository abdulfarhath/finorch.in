/**
 * M12 J2 (FIX_DECISIONS_TAKEN D-cc3): the live plan list, like Claude Code's todo list. The brain's `plan` tool gives
 * 2-8 short, value-blind items; code keeps ONE `plan` card per run and updates it in place. Ticks come from run
 * events (a step saved, a gate step saved, the run done) by plain word matching: never an AI call. Pure: no DB here
 * (the store is plan-store.ts), so the root `tsx --test` runs it.
 */
import type { TemplateCardValue } from "../../components/templates/parse";

export type PlanItem = { text: string; done: boolean };
export type PlanEvent = { kind: "step"; intent: string } | { kind: "done" };

export const PLAN_MIN = 2;
export const PLAN_MAX = 8;
export const PLAN_ITEM_MAX = 80;

/** The one plan card of a run: `{t: "plan", v: 1, data: {runId, items: [{text, done}]}}` (code only). */
export const planCard = (runId: string, items: readonly PlanItem[]): TemplateCardValue => ({
  t: "plan", v: 1, data: { runId, items: items.map((i) => ({ text: i.text, done: i.done })) },
});

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** A new plan call replaces the items; an item with the same words as an old ticked one keeps its tick. */
export function replacePlan(old: readonly PlanItem[] | null, texts: readonly string[]): PlanItem[] {
  const ticked = new Set((old ?? []).filter((i) => i.done).map((i) => key(i.text)));
  return texts.map((text) => ({ text, done: ticked.has(key(text)) }));
}

/** Small words that say nothing about which item a step belongs to. */
const STOP = new Set([
  "the", "and", "for", "with", "into", "from", "then", "this", "that", "your", "you", "its", "box", "button", "field",
  "page", "step", "tab", "site", "now", "all", "any", "one", "new", "out", "off", "via", "per", "are", "was", "has",
]);

/** Words of a text: letters / digits, 3+ characters, no stop word, `[session.x]` tags removed (they are names). */
const words = (s: string) => new Set(
  key(s.replace(/\[session\.[a-z0-9_]+\]/gi, " ")).split(" ").filter((w) => w.length >= 3 && !STOP.has(w)),
);
/** A word of the step counts when an item word equals it or one starts with the other (search / searching). */
const score = (item: string, step: ReadonlySet<string>) => {
  let n = 0;
  for (const w of words(item)) if ([...step].some((s) => s === w || (Math.min(s.length, w.length) >= 4 && (s.startsWith(w) || w.startsWith(s))))) n++;
  return n;
};

/**
 * One run event on the plan. `done`: every item is ticked. A saved step: the open item whose words best match the
 * step's intent (ties: the earlier one); no match: the next open item, but never the LAST open item (it waits for a
 * match or the run's end, so a long run does not tick the whole list early). null = no change.
 */
export function tickPlan(items: readonly PlanItem[], ev: PlanEvent): PlanItem[] | null {
  const open = items.map((it, i) => ({ it, i })).filter((x) => !x.it.done);
  if (!open.length) return null;
  if (ev.kind === "done") return items.map((i) => ({ ...i, done: true }));
  const step = words(ev.intent);
  let best = -1;
  let bestScore = 0;
  for (const { it, i } of open) {
    const s = score(it.text, step);
    if (s > bestScore) { best = i; bestScore = s; }
  }
  if (best < 0) {
    if (open.length === 1) return null;
    best = open[0]!.i;
  }
  return items.map((it, i) => (i === best ? { ...it, done: true } : it));
}
