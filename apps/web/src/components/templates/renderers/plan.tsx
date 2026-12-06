"use client";
/** @jsxRuntime automatic */

import type { PlanData } from "../schemas";
import type { RendererProps } from "../ui";

/**
 * M12 J2: the live plan (like Claude Code's todo list). A plain checklist straight in the agent bubble: one line per
 * item, "☐" open, "✓" done (grey). No box, no title, no button (TASTE: small, neat, like WhatsApp). Code updates the
 * card in place as steps are saved; the 5 s chat refresh shows the new ticks.
 */
export function Plan({ data }: RendererProps<PlanData>) {
  const done = data.items.filter((i) => i.done).length;
  return (
    <ul className="tpl-plan" aria-label={`Plan: ${done} of ${data.items.length} done`}>
      {data.items.map((it, i) => (
        <li key={i} className={it.done ? "is-done" : undefined}>
          <span className="tpl-plan__mark" aria-hidden="true">{it.done ? "✓" : "☐"}</span>
          <span className="tpl-sr-only">{it.done ? "done: " : "to do: "}</span>
          {it.text}
        </li>
      ))}
    </ul>
  );
}
