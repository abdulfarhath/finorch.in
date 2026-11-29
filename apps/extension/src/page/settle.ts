// DOM-quiet wait before a snapshot: a click often changes the page a moment later (Gmail appends its compose dialog
// after the click handler returns), so "tab complete + a fixed sleep" snapshots the old page. Ported from the owner's
// flowprint extension (content/lib/observe.js:449 observer + filter, content/capture.js:27-35 debounce + ceiling):
// a MutationObserver, quiet debounce, hard ceiling. Reads no page content: only "something changed, when".
const QUIET_MS = 400; // longer than the worker's 300 ms sleep, so a change that starts within it is always seen
const MAX_MS = 2500; // pages that never stop mutating (spinners, carousels, tickers)
const WATCH_MS = 6000; // the observer is dropped this long after the last arm

// Decoration regions (flowprint content/lib/observe.js:27): parts of a page that change all the time and mean nothing
// for the next step. A change inside one does not hold the snapshot back.
export const ANIM_SEL =
  '[class*="anim"], [class*="spinner"], [class*="loader"], [class*="loading"], [class*="carousel"], [class*="ticker"], [class*="marquee"], [class*="progress"], [class*="skeleton"], canvas, video, [aria-live]';

interface NodeLike {
  closest?(selector: string): unknown;
  parentElement?: { closest(selector: string): unknown } | null;
}
/** The two fields of a MutationRecord this file reads. Structural, so a test needs no DOM. */
export interface RecordLike {
  type: string;
  target: NodeLike;
}

/**
 * True when at least one record is a structural change outside a decoration region (flowprint A2 filter,
 * observe.js:468-479). Text ticks (clocks, counters) never count.
 */
export function countsAsChange(records: readonly RecordLike[]): boolean {
  for (const r of records) {
    if (r.type === "characterData") continue;
    const el = typeof r.target.closest === "function" ? r.target : r.target.parentElement;
    if (el?.closest?.(ANIM_SEL)) continue;
    return true;
  }
  return false;
}

let mo: MutationObserver | undefined;
let last = 0;
let off: ReturnType<typeof setTimeout> | undefined;

/** Start (or keep) watching. Called right after an act and at every snapshot request. */
export function armSettle(): void {
  clearTimeout(off);
  off = setTimeout(() => { mo?.disconnect(); mo = undefined; }, WATCH_MS);
  if (mo) return;
  last = performance.now();
  mo = new MutationObserver((records) => {
    if (countsAsChange(records)) last = performance.now();
  });
  mo.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["hidden", "aria-hidden", "aria-expanded", "open", "class", "style", "disabled"],
  });
}

/** Resolves when the DOM had no structural change for QUIET_MS, or after MAX_MS. */
export function whenQuiet(): Promise<void> {
  armSettle();
  const start = performance.now();
  return new Promise((resolve) => {
    const tick = () => {
      const now = performance.now();
      const wait = Math.min(last + QUIET_MS - now, start + MAX_MS - now);
      if (wait <= 0) resolve();
      else setTimeout(tick, Math.min(wait, 100));
    };
    tick();
  });
}
