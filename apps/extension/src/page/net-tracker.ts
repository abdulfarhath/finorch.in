// C3: which network requests are in flight, and how old. Pure (the clock is passed in). The MAIN-world hook (net-hook.ts)
// tells the content script "request n started / ended" with no URL, no body, no header: only a number and a clock reading.
import { NET_AGE_MS } from "./ready.ts";

export interface NetTracker {
  start(id: number): void;
  end(id: number): void;
  /** Requests started less than `ageMs` ago and not ended. An older one is a long-poll or a beacon: not waited for. */
  busy(): number;
}

/** Most requests kept at once: a page that never ends them cannot grow this without bound. */
const MAX_TRACKED = 500;

export function createNetTracker(now: () => number, ageMs = NET_AGE_MS): NetTracker {
  const open = new Map<number, number>();
  return {
    start(id) {
      if (open.size >= MAX_TRACKED) open.delete(open.keys().next().value as number);
      open.set(id, now());
    },
    end(id) { open.delete(id); },
    busy() {
      const t = now();
      let n = 0;
      for (const [id, at] of open) {
        if (t - at >= ageMs) open.delete(id);
        else n++;
      }
      return n;
    },
  };
}
