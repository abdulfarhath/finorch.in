/**
 * D-srv: [Take over] / [Give back] for a server-browser run. The HOST does both halves, in this order, with the extension
 * worker's own side-panel messages (background.ts take_over / resume), so the server browser acts like the real extension:
 *  take over = host sends `take_over` to the worker FIRST (trusted input released, `do` refused, the engine told to hold),
 *              and only then lets the user's clicks and keys reach Chrome;
 *  give back = input goes off FIRST, then `resume` (the worker tells the engine and takes a fresh snapshot).
 * The web route does NOT also pause or resume the run in the engine: that was a second pause and a second resume. It only
 * audits. If the host refuses, nothing changed.
 */
export interface TakeoverDeps {
  hostTakeover(on: boolean): Promise<boolean>;
  audit(on: boolean): Promise<void>;
}

export async function takeOver(d: TakeoverDeps, on: boolean): Promise<{ ok: boolean; error?: string }> {
  const ok = await d.hostTakeover(on).catch(() => false);
  if (!ok) return { ok: false, error: on ? "The browser is not available, so you cannot take over now." : "The agent could not go on." };
  await d.audit(on).catch(() => undefined); // an audit failure never undoes the hand-over
  return { ok: true };
}
