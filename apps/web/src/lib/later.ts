/**
 * S5 (SPEC-5 §7, CORE2-0 bench): fire-and-forget work after a commit (brain event lines, chat summaries, task end,
 * the training loop's resume after a status change). `later(what, fn, ms)` runs `fn` after `ms` (0 = next turn) and
 * logs a failure by name only (never a value). `laterIdle()` resolves when no such work is waiting or running, so the
 * bench knows the server is idle without sleeping. The app behaves as before: the work runs, nothing waits for it.
 */
type LaterState = { pending: Set<Promise<void>> };
const g = globalThis as unknown as { orcheshLater?: LaterState };
const state: LaterState = (g.orcheshLater ??= { pending: new Set() });

export function later(what: string, fn: () => unknown, ms = 0): void {
  const p: Promise<void> = new Promise<void>((resolve) => setTimeout(resolve, ms))
    .then(fn)
    .then(() => undefined, (e: unknown) => console.error(`later: ${what} failed:`, e instanceof Error ? e.name : typeof e))
    .finally(() => state.pending.delete(p));
  state.pending.add(p);
}

/** Resolves when every `later` job (and every job those started) has finished. */
export async function laterIdle(): Promise<void> {
  while (state.pending.size) await Promise.allSettled([...state.pending]);
}
