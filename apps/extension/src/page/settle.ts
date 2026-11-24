// DOM-quiet wait before a snapshot: a click often changes the page a moment later (Gmail appends its compose dialog
// after the click handler returns), so "tab complete + a fixed sleep" snapshots the old page. Ported from the owner's
// flowprint extension (content/lib/observe.js:449 observer + filter, content/capture.js:27-35 debounce + ceiling):
// a MutationObserver, quiet debounce, hard ceiling. Reads no page content: only "something changed, when".
const QUIET_MS = 400; // longer than the worker's 300 ms sleep, so a change that starts within it is always seen
const MAX_MS = 2500; // pages that never stop mutating (spinners, carousels, tickers)
const WATCH_MS = 6000; // the observer is dropped this long after the last arm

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
    // Structural changes only (flowprint A2 filter): text ticks (clocks, counters) do not hold the snapshot back.
    if (records.some((r) => r.type !== "characterData")) last = performance.now();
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
