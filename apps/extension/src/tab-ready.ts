// B3: the worker waits for the run tab's load by its own events (chrome.tabs.onUpdated), not by a fixed sleep.
// Pure: the tab, the event feed and the timers are passed in (tab-ready.test.ts runs it on fakes).
export const NAV_GRACE_MS = 60; // a click's navigation starts within this; a tab "complete" after it is the page we want
export const LOAD_MAX_MS = 15_000;
export const RECHECK_MS = 250; // while loading, the tab is asked again this often: an event missed in a race or a closed tab cannot stall the wait

export interface TabDeps<T extends { status?: string }> {
  get(): Promise<T | null>;
  /** Subscribe to the tab's status changes; returns the unsubscribe. */
  listen(cb: (status: string | undefined) => void): () => void;
  /** A timer; returns its cancel. */
  timer(fn: () => void, ms: number): () => void;
}

/** Resolves with the tab once it is not loading: at once when complete (after a short grace for a navigation just starting), else on its `complete` event, at most `maxMs`. */
export function waitTabReady<T extends { status?: string }>(d: TabDeps<T>, o: { graceMs?: number; maxMs?: number } = {}): Promise<T | null> {
  return new Promise((resolve) => {
    let done = false;
    let loading = false;
    let cancelGrace: (() => void) | undefined;
    let cancelRecheck: (() => void) | undefined;
    const stops: (() => void)[] = [];
    const finish = () => {
      if (done) return;
      done = true;
      for (const s of stops) s();
      cancelGrace?.();
      cancelRecheck?.();
      void d.get().then(resolve, () => resolve(null));
    };
    // While loading: ask the tab again every RECHECK_MS. A `complete` that fired before get() answered "loading", or a
    // tab closed meanwhile (get gives null), ends the wait here instead of at the 15 s cap.
    const recheck = () => {
      cancelRecheck = d.timer(() => {
        if (done) return;
        void d.get().then((t) => {
          if (done) return;
          if (!t || t.status === "complete") return finish();
          recheck();
        }, () => finish());
      }, RECHECK_MS);
    };
    stops.push(d.listen((status) => {
      if (status === "loading") {
        if (!loading) recheck();
        loading = true;
        cancelGrace?.();
        cancelGrace = undefined;
      } else if (status === "complete" && loading) finish();
    }));
    stops.push(d.timer(finish, o.maxMs ?? LOAD_MAX_MS));
    void d.get().then((t) => {
      if (done) return;
      if (!t) return finish();
      if (t.status === "loading") {
        if (!loading) recheck();
        loading = true;
      } else if (!loading) cancelGrace = d.timer(finish, o.graceMs ?? NAV_GRACE_MS);
    }, () => finish());
  });
}
