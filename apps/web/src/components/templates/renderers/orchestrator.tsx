"use client";
/** @jsxRuntime automatic */

import { TERMS } from "../shared-shim";
import type { RendererProps } from "../ui";

/** Data of an old card: any stored shape; only these three fields are read. */
type OldData = { taskText?: string; title?: string; name?: string; [k: string]: unknown };

/** Words of an old card shown as text: its order, title or name (whatever the kind had), else a fixed line. */
export const oldCardText = (d: OldData): string =>
  d.taskText ?? d.title ?? d.name ?? "An older answer. Open the subagent page for details.";

/**
 * loop 9.4 / 9.6: kinds the chat no longer shows (agent choice, teach, save_subagent, table, chart, compare,
 * file_card). An old stored message of these kinds shows one line of plain text, no buttons.
 */
export function OldCard({ data }: RendererProps<OldData>) {
  return (
    <article className="well card" aria-label={`${TERMS.orchestrator} answer`}>
      <p className="tpl-pre">{oldCardText(data)}</p>
    </article>
  );
}
