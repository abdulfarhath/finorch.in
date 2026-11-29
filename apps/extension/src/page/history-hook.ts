// History hook for single-page apps. Ported from the owner's flowprint extension (main-world/hooks.js:789-801).
// A page router calls history.pushState / replaceState in the page's own JS world; a patch made in the content
// script's isolated world never sees those calls. So src/hook.ts runs this in the MAIN world and posts a message
// with no data ("the route changed, look again"). Reads nothing of the page: no URL, no state, no arguments.
export const NAV_MSG = "__orchesh_nav";
const HOOKED = Symbol.for("orchesh.history-hook");

export const navMessage = (): Record<string, 1> => ({ [NAV_MSG]: 1 });
export const isNavMessage = (data: unknown): boolean =>
  typeof data === "object" && data !== null && (data as Record<string, unknown>)[NAV_MSG] === 1;

type StateFn = (this: unknown, ...args: never[]) => unknown;
/** The two members of `History` this file wraps. Structural, so a test needs no DOM. */
export interface HistoryLike {
  pushState: StateFn;
  replaceState: StateFn;
}

/** Wraps pushState and replaceState once: the original runs first, then `post()`. A failing `post` is swallowed. */
export function hookHistory(history: HistoryLike, post: () => void): void {
  const marked = history as HistoryLike & { [HOOKED]?: true };
  if (marked[HOOKED]) return;
  Object.defineProperty(marked, HOOKED, { value: true });
  for (const fn of ["pushState", "replaceState"] as const) {
    const orig = history[fn] as (this: unknown, ...args: unknown[]) => unknown;
    if (typeof orig !== "function") continue;
    history[fn] = function (this: unknown, ...args: unknown[]) {
      const r = orig.apply(this, args);
      try {
        post();
      } catch {
        // never let the page see an exception from the hook
      }
      return r;
    } as StateFn;
  }
}
