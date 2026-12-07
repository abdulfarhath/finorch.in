/**
 * EXT (lane Y): the recipe loop, pure. `recipe.repeat = {from, to, count: "session.repeat_count"}` runs the steps
 * from..to (by id) `count` times. Only code walks it: replay expands the loop into plain steps before the run (so every
 * iteration is its own step with its own run_steps row, gate and audit row), training plays it as code acts.
 * Never a value: the count is a number the owner chose; the cap is REPEAT_MAX.
 */
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { REPEAT_COUNT_NAME, repeatMax } from "./extend-types";

export type RepeatCount = { ok: true; count: number } | { ok: false; why: "missing" | "invalid" | "over_cap" };

/** The count a run holds (the text of `session.repeat_count`): a whole number 1..REPEAT_MAX. Anything else is refused, never clamped. */
export function repeatCountOf(text: string | null | undefined, free = false): RepeatCount {
  const REPEAT_MAX = repeatMax(free); // D-free: 1000 with free mode ON, else 20
  if (text === null || text === undefined || text.trim() === "") return { ok: false, why: "missing" };
  const t = text.trim();
  if (!/^\d{1,6}$/.test(t)) return { ok: false, why: "invalid" };
  const n = Number(t);
  if (n < 1) return { ok: false, why: "invalid" };
  if (n > REPEAT_MAX) return { ok: false, why: "over_cap" };
  return { ok: true, count: n };
}

/** The plain words that ask the owner for a count again (a card label, never a value). */
export const repeatAskLabel = (why: "missing" | "invalid" | "over_cap", free = false) =>
  why === "over_cap" ? `How many times? I do at most ${repeatMax(free)} at once` : "How many times? A whole number from 1 to " + repeatMax(free);

export { REPEAT_COUNT_NAME };

/** Step id of iteration `n` (1-based) of a loop step: the first iteration keeps the recipe's own id. */
export const iterId = (id: string, n: number): string => (n <= 1 ? id : `${id}.r${n}`);
/** The recipe step id an expanded step id comes from. */
export const baseId = (id: string): string => id.replace(/\.r\d+$/, "");

/** Ids of the loop body, in order (empty when the recipe has no loop). */
export function loopIds(recipe: Pick<Recipe, "steps" | "repeat">): string[] {
  if (!recipe.repeat) return [];
  const a = recipe.steps.findIndex((s) => s.id === recipe.repeat!.from);
  const b = recipe.steps.findIndex((s) => s.id === recipe.repeat!.to);
  return a < 0 || b < a ? [] : recipe.steps.slice(a, b + 1).map((s) => s.id);
}

/**
 * The steps a replay walks: the loop body repeated `count` times in place. Iteration 1 keeps its ids and bytes; the
 * others get `<id>.r<n>`. A recipe with no loop (every old recipe) returns its own steps array unchanged.
 */
export function expandRepeat(recipe: Pick<Recipe, "steps" | "repeat">, count: number): RecipeStep[] {
  const body = loopIds(recipe);
  if (!body.length) return recipe.steps;
  const first = recipe.steps.findIndex((s) => s.id === body[0]);
  const bodySteps = recipe.steps.slice(first, first + body.length);
  const copies = Array.from({ length: Math.max(1, count) }, (_, k) => bodySteps.map((s) => (k === 0 ? s : { ...s, id: iterId(s.id, k + 1) })));
  return [...recipe.steps.slice(0, first), ...copies.flat(), ...recipe.steps.slice(first + body.length)];
}

/** Is this (expanded) step id in the loop body of the recipe? Its iteration number (1-based) too. */
export function loopStepOf(recipe: Pick<Recipe, "steps" | "repeat">, id: string): { base: string; n: number } | undefined {
  const base = baseId(id);
  if (!loopIds(recipe).includes(base)) return undefined;
  const m = /\.r(\d+)$/.exec(id);
  return { base, n: m ? Number(m[1]) : 1 };
}
