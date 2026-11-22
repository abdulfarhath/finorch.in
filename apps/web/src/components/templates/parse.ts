import { z } from "zod";
import { CATALOG, catalogEntry, zEnvelope } from "./catalog";
import type { Template } from "./shared-shim";

/** A checked card, stored and passed as `{t, v, data}`. */
export type TemplateCardValue = { t: Template; v: number; data: unknown };

export type ParseResult =
  | { ok: true; card: TemplateCardValue }
  /** `error` is short and safe to send back to the producer for the one retry (T2). `card` is the text fallback. */
  | { ok: false; error: string; card: TemplateCardValue };

export const FALLBACK_TEXT = "I could not show this answer as a card. Ask again, or open the run for details.";

export const textFallback = (markdown = FALLBACK_TEXT): TemplateCardValue => ({ t: "text", v: 1, data: { markdown } });

/**
 * Validate a card at a trust boundary (AI tool output, DB row, API body).
 * - `from: "ai"`: the plan schema only; `facts` and code-only templates are refused.
 * - `from: "stored"` (default): the stored schema (plan schema + enricher facts).
 * On failure returns the `text` fallback card with the reason.
 */
export function parseTemplate(input: unknown, opts: { from?: "ai" | "stored" } = {}): ParseResult {
  const from = opts.from ?? "stored";
  const env = zEnvelope.safeParse(input);
  if (!env.success) return { ok: false, error: z.prettifyError(env.error), card: textFallback() };
  const { t, v, data } = env.data;
  const latest = CATALOG[t].latest;
  const entry = catalogEntry(t, v);
  if (!entry) return { ok: false, error: `unknown version ${v} for template ${t}`, card: textFallback() };
  if (from === "ai" && (v !== latest || !entry.producers.includes("ai"))) {
    return { ok: false, error: `template ${t} v${v} is not allowed from the AI`, card: textFallback() };
  }
  const r = (from === "ai" ? entry.ai : entry.data).safeParse(data);
  if (!r.success) return { ok: false, error: `${t}: ${z.prettifyError(r.error)}`, card: textFallback() };
  return { ok: true, card: { t, v, data: r.data } };
}
