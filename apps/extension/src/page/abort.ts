// M12 J6 (D-cc6): "abort_step". The user steered or said stop while a step runs: the act in flight stops at its next
// wait (a click's effect look, a retry way, the worker's WAIT) and replies `aborted`. Pure: no DOM, no chrome.*, so
// root `tsx --test` runs it. One instance per act: `reset()` when an act starts, `abort()` from the abort message.

export interface StepAbort {
  /** True after `abort()` until the next `reset()`. */
  readonly aborted: boolean;
  /** Stop the act in flight: every pending `wait` resolves at once with "aborted". */
  abort(): void;
  /** A new act starts: not aborted, no pending wait. */
  reset(): void;
  /** Wait `ms`, or less when aborted: "time" = the full wait ran, "aborted" = cut short (or aborted before). */
  wait(ms: number): Promise<"time" | "aborted">;
}

export function stepAbort(timer: { set: (fn: () => void, ms: number) => unknown; clear: (h: unknown) => void } = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}): StepAbort {
  let aborted = false;
  const wakes = new Set<() => void>();
  return {
    get aborted() { return aborted; },
    abort() {
      aborted = true;
      for (const w of [...wakes]) w();
    },
    reset() {
      aborted = false;
    },
    wait(ms) {
      if (aborted) return Promise.resolve("aborted");
      return new Promise((resolve) => {
        const h = timer.set(() => { wakes.delete(wake); resolve("time"); }, ms);
        const wake = () => { timer.clear(h); wakes.delete(wake); resolve("aborted"); };
        wakes.add(wake);
      });
    },
  };
}
