"use client";
/** @jsxRuntime automatic */

import type { TextData } from "../schemas";
import { TERMS } from "../shared-shim";
import type { RendererProps } from "../ui";

// loop 9.6: table, chart, compare and file_card are no longer shown; old messages of those kinds use OldCard.

// ---- 3.17 text ----
// shortcut: markdown shown as plain paragraphs (no markup parsed) — upgrade: a tiny safe markdown renderer (bold, lists, links)
export function Text({ data }: RendererProps<TextData>) {
  const paras = data.markdown.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  return (
    <article className="well card" aria-label={`${TERMS.orchestrator} answer`}>
      {paras.map((p, i) => (
        <p key={i} className="tpl-pre">
          {p}
        </p>
      ))}
    </article>
  );
}
