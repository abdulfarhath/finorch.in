/**
 * P2 (D-144): the prompt-injection guard on a snapshot, before its table goes to the explorer or the replay resolver.
 * A label or selected text that talks to the agent (flagInjection) becomes "[hidden text]"; a flagged list option is
 * dropped. Same ids, same roles and states: code (gates, step saver, expect) still reads the full snapshot, so a hidden
 * label never weakens R1 / R4.
 *
 * SPEC-3 M11.3: moved here from apps/web engine/page-guard.ts (no behaviour change) with the explorer table builder, so
 * the simulator's eval runner builds the explorer's page table with the same code as the run loop.
 */
import {
  EXPLORER_TABLE_CHARS, toBudgetTable, withoutSessionText, type PageDelta, type PrefixTags, type Snapshot,
} from "@orchesh/snapshot";
import { flagInjection, scrubPageText } from "./injection.ts";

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

/**
 * The explorer's page table (D-102, D-144, R2): page text aimed at the agent is hidden first, then session values are
 * masked as [session.x] / [starts with session.x] tags, then the budget table (EXPLORER_TABLE_CHARS; `delta` puts the
 * elements new since the last act first). `reasons`: what the guard hid (code words only, for the run's audit note).
 */
export function explorerTable(
  snap: Snapshot,
  tags: { exact: ReadonlyMap<string, string>; prefix?: PrefixTags },
  delta?: PageDelta,
  /** CORE3-A2: a larger budget (the retry ladder's re-ask sends the full table). */
  maxChars: number = EXPLORER_TABLE_CHARS,
  /** Quality mode (Q3): no label cap, no repeat or run cut; only `maxChars` (the context limit) cuts. */
  full = false,
): { text: string; sent: number; total: number; reasons: string[] } {
  const guarded = withoutInjection(snap);
  const table = toBudgetTable(withoutSessionText(guarded.snap, tags.exact, tags.prefix), maxChars, delta, full);
  return { ...table, reasons: guarded.reasons };
}
