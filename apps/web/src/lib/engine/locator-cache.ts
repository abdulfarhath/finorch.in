/**
 * D-core3-b5: the same-run locator cache. (page_sig + intent) -> the element (role + label) the explorer chose, so a
 * step that comes again on the same kind of page needs no model call. Per run, in memory, value-blind (labels the
 * snapshot already shows; a label that is a session value is dropped by the caller as in saved steps).
 *
 * Dropped when the element is not found exactly once on the page, or the act failed. Never serves or stores a D-cc2
 * gate control (Submit / Send / File...): the gate click always goes to the user's Yes.
 */
import type { Snapshot } from "@orchesh/snapshot";

/** Target only (never a value): a CLICK's element and the words the explorer gave for it. */
export interface Located { op: string; role: string; label: string; reason: string }

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const keyOf = (pageSig: string, intent: string) => `${pageSig}|${norm(intent)}`;

/**
 * CORE3-B5 (7): the key of a click on a search-submit button (the markup flag `SnapEl.search` on a button) when the run has no
 * plan item to key on. A fixed token, not words: nothing is decided by what it says.
 */
export const SEARCH_INTENT = "\u0001search";

/** A remembered element is served at most this often (a cached loop between two pages ends; the model is asked again). */
export const MAX_REUSE = 1;

export class LocatorCache {
  private rows = new Map<string, Located & { uses: number }>();
  hits = 0;

  /** Remember a worked act. `gate` set (a gate control by scanGates) or no label: not stored. */
  put(pageSig: string, intent: string, hit: Located, gate?: string): void {
    if (gate || !hit.label || !norm(intent)) return;
    this.rows.set(keyOf(pageSig, intent), { ...hit, uses: 0 });
  }

  /** The element id on THIS page, or undefined (and the row is dropped) when it is not there exactly once or the page changed. */
  find(snap: Snapshot, intent: string, gateOf: (id: number) => string | undefined): { id: number; row: Located } | undefined {
    const k = keyOf(snap.page_sig, intent);
    const row = this.rows.get(k);
    if (!row) return undefined;
    const ids = snap.els.filter((e) => e.role === row.role && e.label === row.label && !e.secret).map((e) => e.id);
    if (ids.length !== 1 || gateOf(ids[0]!)) { this.rows.delete(k); return undefined; }
    if (row.uses >= MAX_REUSE) { this.rows.delete(k); return undefined; }
    row.uses += 1;
    this.hits += 1;
    return { id: ids[0]!, row };
  }

  drop(pageSig: string, intent: string): void { this.rows.delete(keyOf(pageSig, intent)); }
  /** A page_sig change leaves old rows unreachable; this clears them too. */
  clear(): void { this.rows.clear(); }
}
