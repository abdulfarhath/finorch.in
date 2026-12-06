/**
 * CORE2-0 bench: the process timers, watched. Production code keeps its real delays; the bench only (1) counts every
 * short timer (<= 10 s) that is waiting, so `world.idle()` knows when nothing is scheduled, and (2) shortens those
 * delays to 1 ms, so a 300 ms "after commit" kick or a 2 s look-again does not slow the bench. Long timers (the 45 s
 * reply timeouts, the 30 min site ask) keep their delay and are not counted: they are clean-up, not work.
 * The order of timers is kept (all short delays become equal, so they fire in the order they were set).
 */
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };
export const realSetTimeout = real.setTimeout;

const SHORT_MS = 10_000;
const pending = new Set<unknown>();
let installed = false;

export function installClock(): void {
  if (installed) return;
  installed = true;
  globalThis.setTimeout = ((fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const d = Number(ms ?? 0);
    if (!(d <= SHORT_MS)) return real.setTimeout(fn, d, ...args);
    const h: unknown = real.setTimeout(() => {
      pending.delete(h);
      fn(...args);
    }, d > 0 ? 1 : 0);
    pending.add(h);
    return h;
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((h?: Parameters<typeof clearTimeout>[0]) => {
    pending.delete(h);
    real.clearTimeout(h);
  }) as typeof clearTimeout;
}

/** Short timers still waiting. */
export const timersPending = () => pending.size;

export const sleepReal = (ms: number) => new Promise<void>((r) => real.setTimeout(r, ms));
