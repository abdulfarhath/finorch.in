/**
 * P2 (D-144): the prompt-injection guard on a snapshot, before its table goes to the explorer or the replay resolver.
 * A label or selected text that talks to the agent (@orchesh/ai-proxy flagInjection) becomes "[hidden text]"; a
 * flagged list option is dropped. Same ids, same roles and states: code (gates, step saver, expect) still reads the full
 * snapshot, so a hidden label never weakens R1 / R4.
 */
import { flagInjection, scrubPageText } from "@orchesh/ai-proxy";
import type { Snapshot } from "@orchesh/snapshot";

export function withoutInjection(snap: Snapshot): { snap: Snapshot; reasons: string[] } {
  const reasons: string[] = [];
  const clean = (t: string) => {
    const s = scrubPageText(t);
    reasons.push(...s.reasons);
    return s.text;
  };
  const els = snap.els.map((e) => {
    if (e.label === undefined && e.selected === undefined && !e.options) return e;
    const el = { ...e };
    if (el.label !== undefined) el.label = clean(el.label);
    if (el.selected !== undefined) el.selected = clean(el.selected);
    if (el.options) {
      const keep = el.options.filter((o) => !flagInjection(o).flagged);
      if (keep.length < el.options.length) reasons.push("option");
      el.options = keep;
    }
    return el;
  });
  return reasons.length ? { snap: { ...snap, els }, reasons } : { snap, reasons };
}

/** One short note for the run (code words and a count only, never page text). */
export const injectionNote = (reasons: readonly string[]) =>
  `${reasons.length} page text(s) hidden from the AI (${[...new Set(reasons)].join(", ")})`;
