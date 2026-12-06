/**
 * M12 J10 (owner: "like a Claude Code agent … you see what it sees"): what the run looks at when it sends an act, from
 * the value-blind snapshot only: the page's first heading and the label + role of the control the act is on. Labels
 * and headings are what the explorer sees too; a text that equals a session value (`held`) is dropped (R2), and a
 * session tag is cut out. A list row (a WhatsApp chat) has role "row". Pure: no DB, no React.
 */
import type { Snapshot } from "@orchesh/snapshot";

export type Seen = { page?: string; target?: { role: string; label: string } };

const SESSION_TAG = /\[?\b(session|file)\.[a-z0-9_]+\]?/gi;
const tidy = (s: string | undefined, max: number): string => {
  const t = (s ?? "").replace(SESSION_TAG, " ").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

/** `held(text)` = the text is a session value of this run's session (hash check by the caller). */
export function seenOf(snap: Snapshot | undefined, targetId: number | undefined, held: (text: string) => boolean): Seen {
  if (!snap) return {};
  const out: Seen = {};
  const heading = snap.els.find((e) => e.role === "heading" && e.label?.trim());
  if (heading?.label && !held(heading.label.trim())) {
    const page = tidy(heading.label, 60);
    if (page) out.page = page;
  }
  const el = targetId === undefined ? undefined : snap.els.find((e) => e.id === targetId);
  if (el?.label && !held(el.label.trim())) {
    const label = tidy(el.label, 40);
    if (label) out.target = { role: el.row ? "row" : el.role, label };
  }
  return out;
}
