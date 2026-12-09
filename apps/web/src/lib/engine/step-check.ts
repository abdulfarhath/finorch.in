/**
 * Lean tab: the step check (Opus, 1.5-3.2 s) off the hot path. `startCheck` returns at once with a promise that never rejects;
 * the caller goes on (the next explorer call) and `takeVerdict` waits for it before any act is sent. A check that cannot run
 * (error, outage) is no verdict: it never stops the run (as before).
 */
export interface StepVerdict { stepId: string; no: boolean; reason: string }
export type PendingCheck = Promise<StepVerdict | undefined>;

export function startCheck(run: () => Promise<StepVerdict | undefined>, onError?: (e: unknown) => void): PendingCheck {
  let p: Promise<StepVerdict | undefined>;
  try { p = run(); } catch (e) { p = Promise.reject(e); }
  return p.catch((e: unknown) => { onError?.(e); return undefined; });
}

/** The verdict of the check in `slot` (and the slot emptied), or undefined when there was none. */
export async function takeVerdict(slot: { pendingCheck?: PendingCheck }): Promise<StepVerdict | undefined> {
  const p = slot.pendingCheck;
  if (!p) return undefined;
  slot.pendingCheck = undefined;
  return p;
}

/**
 * After a send that was refused ("again"): when it was held back by a failed step check (`heldNo`) nothing is in flight, so the
 * run needs a fresh look to wake. Returns true when it asked for one.
 */
export function wakeIfHeld(l: { heldNo?: boolean | undefined; snap?: unknown }, result: "again" | "done", askLook: () => void): boolean {
  if (result !== "again" || !l.heldNo) return false;
  l.heldNo = undefined;
  l.snap = undefined;
  askLook();
  return true;
}
