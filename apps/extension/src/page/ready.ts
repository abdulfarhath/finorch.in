// C3 (fast replay) readiness wait (pure: the clock and the page are passed in, so a test runs it on a simulated clock).
// "Settled" = the document is loaded, no network request that is still young is in flight, and the DOM had no structural
// change for QUIET_MS. Event-based (browser-use settle() idea, written fresh): it ends the moment the page is ready, never
// at a fixed time. Hard caps, measured from the START OF THE ACT (or the navigation), not from the call: ACT_CAP_MS after an
// act, NAV_CAP_MS after a page load / route change. A request older than NET_AGE_MS (long-poll, analytics beacon) is not waited
// for. A page still empty at the cap is not the extension's problem: the server's loading wait (guard.ts loadDecision) looks again.
export const QUIET_MS = 80; // no structural DOM change for this long = drawn
export const ACT_CAP_MS = 800; // after an act: give up waiting for quiet / network at this age
export const NAV_CAP_MS = 3000; // after a navigation or a fresh document
export const NET_AGE_MS = 1500; // a request in flight longer than this is long-poll / analytics: not waited for
export const POLL_MS = 20;
/** Names kept for callers that import the old caps. */
export const QUIET_CAP_MS = ACT_CAP_MS;
export const BUSY_CAP_MS = NAV_CAP_MS;

export interface ReadyPage {
  /** The document or tab is still loading. */
  loading(): boolean;
  /** Young requests in flight (see NET_AGE_MS), where the environment can say (0 when it cannot). */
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
  /** quiet: settled; quiet_cap: the DOM never went quiet by the cap; busy_cap: still loading / requests in flight at the cap. */
  why: "quiet" | "quiet_cap" | "busy_cap";
}

/**
 * Waits until the page is settled or `capMs` after `originMs` (the act's start; default now). A cap already passed returns at
 * once (the act's own reply already took that time). `ms` is what this call waited.
 */
export async function waitReady(page: ReadyPage, clock: ReadyClock, o: { quietMs?: number; capMs?: number; originMs?: number } = {}): Promise<Ready> {
  const quiet = o.quietMs ?? QUIET_MS;
  const start = clock.now();
  const deadline = (o.originMs ?? start) + (o.capMs ?? ACT_CAP_MS);
  let calmSince = start; // when the page last stopped being busy
  let busySeen = false; // a page that was busy is judged quiet from the moment it stopped being busy
  for (;;) {
    const now = clock.now();
    const busy = page.loading() || (page.netBusy?.() ?? 0) > 0;
    if (busy) {
      calmSince = now;
      busySeen = true;
    } else if (now - (busySeen ? Math.max(page.lastChange(), calmSince) : page.lastChange()) >= quiet) return { ms: now - start, why: "quiet" };
    if (now >= deadline) return { ms: now - start, why: busy ? "busy_cap" : "quiet_cap" };
    await clock.sleep(Math.min(POLL_MS, Math.max(1, deadline - now)));
  }
}
