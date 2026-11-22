"use client";

import "./templates.css";
import type { OnTemplateAction } from "./actions";
import { parseTemplate, textFallback } from "./parse";
import { REGISTRY } from "./registry";

/**
 * Renders one answer card `{t, v, data}`. The card is untrusted (AI output or a stored row), so it is
 * validated here with strict zod schemas; anything invalid shows the `text` fallback, never raw JSON.
 * Renderers show facts from `data` only (no fetching inside).
 */
export function TemplateCard({ card, onAction }: { card: unknown; onAction: OnTemplateAction }) {
  const parsed = parseTemplate(card);
  const c = parsed.card;
  const node = REGISTRY[c.t].versions[c.v]?.render(c.data, onAction);
  return node ?? REGISTRY.text.versions[1]!.render(textFallback().data, onAction);
}
