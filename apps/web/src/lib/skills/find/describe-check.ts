/**
 * FIND layer 2: code validates the one description the model writes at save. Pure. The model got labels only (the skill's
 * name, its site and its step labels); code still refuses any text that holds a value of the run (R2), is too long,
 * or has the wrong shape. A refused answer is never stored.
 */
import { textHoldsValue } from "@orchesh/shared";
import { z } from "zod";

export const DESCRIPTION_MAX = 140;
export const EXAMPLE_MAX = 90;
export const EXAMPLES_MIN = 3;
export const EXAMPLES_MAX = 8;
/** Examples a merge may add to the kept skill (the kept skill never holds more than this). */
export const EXAMPLES_KEPT = 12;

export const zDescribe = z.object({
  description: z.string().max(400),
  examples: z.array(z.string().max(300)).max(20),
});
export type Description = { description: string; examples: string[] };

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * The checked description, or null. `values`: every value the run held (the order's quotes and the typed ones): none may
 * be in the text. `{{`-like slots, URLs and e-mail marks are refused too (a description is plain words).
 */
export function checkDescribed(raw: unknown, values: readonly string[]): Description | null {
  const p = zDescribe.safeParse(raw);
  if (!p.success) return null;
  const description = clean(p.data.description);
  if (!description || description.length > DESCRIPTION_MAX) return null;
  const seen = new Set<string>();
  const examples: string[] = [];
  for (const e of p.data.examples.map(clean)) {
    const k = e.toLowerCase();
    if (!e || e.length > EXAMPLE_MAX || seen.has(k)) continue;
    seen.add(k);
    examples.push(e);
  }
  if (examples.length < EXAMPLES_MIN) return null;
  const all = [description, ...examples];
  if (all.some((t) => /[<>]|https?:|@|\d{4,}/.test(t))) return null; // plain words: no link, no mail, no long number
  if (all.some((t) => values.some((v) => textHoldsValue(t, v)))) return null;
  return { description, examples: examples.slice(0, EXAMPLES_MAX) };
}
