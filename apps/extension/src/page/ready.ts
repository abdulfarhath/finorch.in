// B3 readiness wait (pure: the clock and the page are passed in, so a test runs it on a simulated clock).
// "Ready" = the page is not loading, no network request is known to be in flight, and the DOM had no structural
// change for QUIET_MS. A fixed sleep either wastes time on a fast page or cuts a slow one; this waits only as long as
// the page needs. Upper bounds stay: the quiet window gives up QUIET_CAP_MS after the page stopped being busy (pages
// that never stop mutating), and a page that stays busy gives up at BUSY_CAP_MS.
export const QUIET_MS = 150; // no structural DOM change for this long = drawn
export const QUIET_CAP_MS = 3000; // spinners, tickers: stop waiting for quiet after this
export const BUSY_CAP_MS = 15_000; // a page that is still loading (or has requests in flight) this long is not waited for
export const POLL_MS = 25;

export interface ReadyPage {
  /** The document or tab is still loading. */
  loading(): boolean;
  /** Requests in flight, where the environment can say (0 when it cannot). */
  netBusy?(): number;
  /** Clock time (ms) of the last structural DOM change that counts (a change just before the wait began counts). */
  lastChange(): number;
}
export interface ReadyClock {
  now(): number;
  sleep(ms: number): Promise<void>;
}
export interface Ready {
  ms: number;
  why: "quiet" | "quiet_cap" | "busy_cap";
}

export async function waitReady(page: ReadyPage, clock: ReadyClock, o: { quietMs?: number; quietCapMs?: number; busyCapMs?: number } = {}): Promise<Ready> {
  const quiet = o.quietMs ?? QUIET_MS;
  const quietCap = o.quietCapMs ?? QUIET_CAP_MS;
  const busyCap = o.busyCapMs ?? BUSY_CAP_MS;
  const start = clock.now();
  let calmSince = start; // when the page last stopped being busy
  let busySeen = false; // a page that was busy is judged quiet from the moment it stopped being busy
  for (;;) {
    const now = clock.now();
    if (page.loading() || (page.netBusy?.() ?? 0) > 0) {
      calmSince = now;
      busySeen = true;
      if (now - start >= busyCap) return { ms: now - start, why: "busy_cap" };
    } else {
      if (now - (busySeen ? Math.max(page.lastChange(), calmSince) : page.lastChange()) >= quiet) return { ms: now - start, why: "quiet" };
      if (now - calmSince >= quietCap) return { ms: now - start, why: "quiet_cap" };
    }
    await clock.sleep(POLL_MS);
  }
}
