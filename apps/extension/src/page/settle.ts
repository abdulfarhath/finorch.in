// DOM-quiet wait before a snapshot: a click often changes the page a moment later (Gmail appends its compose dialog
// after the click handler returns), so "tab complete + a fixed sleep" snapshots the old page. Ported from the owner's
// flowprint extension (content/lib/observe.js:449 observer + filter, content/capture.js:27-35 debounce + ceiling):
// a MutationObserver, quiet debounce, hard ceiling, decoration filter, volume breaker. Reads no page content: only
// "something changed, when".
import { ACT_CAP_MS, NAV_CAP_MS, QUIET_MS, waitReady, type Ready } from "./ready.ts";
import { createNetTracker } from "./net-tracker.ts";
// B3 + C3: the quiet window, the caps and the network age are in ready.ts (pure, tested on a simulated clock).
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
interface RecordLike {
  type: string;
  target: NodeLike;
}

/**
 * True when at least one record is a structural change outside a decoration region (flowprint A2 filter,
 * observe.js:468-479). Text ticks (clocks, counters) never count.
 */
export function countsAsChange(records: readonly RecordLike[], maxScan = SCAN_MAX): boolean {
  // Lean tab: a big app (a chat app, Gmail) sends thousands of records in one callback, and each `closest(ANIM_SEL)` walks the
  // ancestors with a long selector. At most `maxScan` records are looked at: the first half and the last half of the burst.
  const n = records.length;
  const half = Math.ceil(maxScan / 2);
  for (let i = 0; i < n; i++) {
    if (i === half && n > maxScan) i = Math.max(half, n - (maxScan - half)); // skip the middle of a big burst
    const r = records[i]!;
    if (r.type === "characterData") continue;
    const el = typeof r.target.closest === "function" ? r.target : r.target.parentElement;
    if (el?.closest?.(ANIM_SEL)) continue;
    return true;
  }
  return false;
}

/** Records looked at one by one in a single observer callback (lean tab). */
export const SCAN_MAX = 100;
/** Records one watch window counts in all; past it the observer disconnects (a page that mutates this much never goes quiet). */
export const WINDOW_RECORD_CAP = 2000;

/** Returns `over(n)`: add `n` records to the window; true = the window's cap is passed (stay disconnected). */
export function createWindowCap(cap = WINDOW_RECORD_CAP): (n: number) => boolean {
  let seen = 0;
  return (n) => {
    seen += n;
    return seen > cap;
  };
}

// Volume breaker (flowprint observe.js:13-14, :450-466): a page that mutates this fast never goes quiet, so every
// step would wait the full MAX_MS. Past the limit its mutations are ignored for the cooldown.
export const BREAKER_PER_SEC = 500;
export const BREAKER_COOLDOWN_MS = 10_000;

/** Returns `tripped(n, now)`: count `n` records seen at `now` (ms); true = the breaker is open, ignore them. */
export function createBreaker(perSec = BREAKER_PER_SEC, cooldownMs = BREAKER_COOLDOWN_MS): (n: number, now: number) => boolean {
  let windowStart = -Infinity;
  let count = 0;
  let until = -Infinity;
  return (n, now) => {
    if (now < until) return true;
    if (now - windowStart > 1000) {
      windowStart = now;
      count = 0;
    }
    count += n;
    if (count <= perSec) return false;
    until = now + cooldownMs;
    count = 0;
    return true;
  };
}

let mo: MutationObserver | undefined;
let last = 0;
// C3: the caps are measured from the START of the act (execute.ts markAct) or of the navigation (route change, fresh document).
let actAt: number | undefined;
let navAt: number | undefined;
/** Requests in flight (net-hook.ts tells the content script; a request older than NET_AGE_MS is not counted). */
export const net = createNetTracker(() => performance.now());
let off: ReturnType<typeof setTimeout> | undefined;
let waiting = 0; // quiet waits in progress: the watcher stays while one is
let over: (n: number) => boolean = createWindowCap();
/** Lean tab: what the watcher did (a test reads it; no page content). `records` = counted in the current/last window. */
export const watchStats = { armed: false, records: 0, windows: 0, capped: 0 };

function disarm(): void {
  clearTimeout(off);
  off = undefined;
  mo?.disconnect();
  mo = undefined;
  watchStats.armed = false;
}

/** Start (or keep) watching. Called right after an act and at every snapshot request. */
export function armSettle(): void {
  clearTimeout(off);
  off = setTimeout(disarm, WATCH_MS);
  if (mo) return;
  last = performance.now();
  const tripped = createBreaker();
  over = createWindowCap();
  watchStats.armed = true;
  watchStats.records = 0;
  watchStats.windows++;
  // Only structure and the few attributes that show or hide something. No characterData (a text tick never counts, so
  // observing it only costs), no old values, and the callback reads records only through `countsAsChange` (bounded).
  mo = new MutationObserver((records) => {
    const now = performance.now();
    watchStats.records += records.length;
    if (over(records.length)) {
      // A page that mutates this much never goes quiet: stop counting for the rest of the window. The quiet wait ends at
      // its cap, like under the breaker, and no more records are queued for this tab.
      watchStats.capped++;
      last = now;
      mo?.takeRecords();
      disarm();
      return;
    }
    if (!tripped(records.length, now) && countsAsChange(records)) last = now;
  });
  mo.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ["hidden", "aria-hidden", "aria-expanded", "open", "class", "style", "disabled"],
  });
}

/** An act starts now: its cap (ACT_CAP_MS) runs from here. */
export function markAct(): void {
  actAt = performance.now();
}

/**
 * A change the observer cannot see: the quiet wait starts again. "nav" (the default: a route change from the history hook)
 * also starts the longer navigation cap; "act" (an act ended) only refreshes the quiet window.
 */
export function noteChange(kind: "nav" | "act" = "nav"): void {
  armSettle();
  last = performance.now();
  if (kind === "nav") navAt = last;
}

/** Which cap and origin apply to a wait that starts at `now` (pure; exported for the tests). */
export function capFor(now: number, marks: { actAt?: number; navAt?: number }): { capMs: number; originMs: number } {
  const recent = (t: number | undefined, cap: number) => (t !== undefined && now - t < cap ? t : undefined);
  const nav = recent(marks.navAt, NAV_CAP_MS);
  const act = recent(marks.actAt, ACT_CAP_MS);
  // A fresh document counts as a navigation (origin 0 = the document's start), unless an act already ran on it.
  const fresh = marks.actAt === undefined && marks.navAt === undefined && now < NAV_CAP_MS ? 0 : undefined;
  if (nav !== undefined && (act === undefined || nav >= act)) return { capMs: NAV_CAP_MS, originMs: nav };
  if (act !== undefined) return { capMs: ACT_CAP_MS, originMs: act };
  if (fresh !== undefined) return { capMs: NAV_CAP_MS, originMs: fresh };
  return { capMs: ACT_CAP_MS, originMs: now };
}

/** The page is quiet right now (nothing loading, no young request, DOM unchanged for `quietMs`): the click check's early end. */
export const pageIdle = (quietMs = QUIET_MS): boolean => document.readyState !== "loading" && net.busy() === 0 && performance.now() - last >= quietMs;

/**
 * Resolves when the page is ready (loaded, no young request, DOM quiet for QUIET_MS), or at the cap counted from the act / navigation start.
 * Lean tab: the watcher is dropped as soon as the wait is over (an act arms it again), not WATCH_MS later.
 */
export function whenQuiet(): Promise<Ready> {
  armSettle();
  waiting++;
  const { capMs, originMs } = capFor(performance.now(), { actAt, navAt });
  return waitReady(
    // After a navigation the document must be fully loaded; after an act only "not still being parsed" (a slow image must not hold every step).
    { loading: () => (capMs === NAV_CAP_MS ? document.readyState !== "complete" : document.readyState === "loading"), netBusy: () => net.busy(), lastChange: () => last },
    { now: () => performance.now(), sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)) },
    { capMs, originMs },
  ).finally(() => { waiting--; if (waiting === 0) disarm(); });
}
