/** D-srv: the pure rules of the viewer relay (no database, no Next): unit-tested in stream-rules.test.ts. */
import { claimViewerToken, verifyViewerToken } from "./viewer-token";

/** Pure: may this upgrade go through? (the checks, in the order that matters) */
export function mayStream(o: { token: string | null; userId: string | null; secret: string; run: (runId: string, userId: string) => boolean; now?: number }): { ok: true; userId: string; runId: string } | { ok: false; why: string } {
  if (!o.userId) return { ok: false, why: "not signed in" };
  if (!o.token) return { ok: false, why: "no token" };
  const t = verifyViewerToken(o.token, { userId: o.userId, secret: o.secret, ...(o.now !== undefined ? { now: o.now } : {}) });
  if (!t.ok) return { ok: false, why: t.reason };
  if (!o.run(t.runId, t.userId)) return { ok: false, why: "not a server run of this user" };
  if (!claimViewerToken(t.jti, t.exp, o.now)) return { ok: false, why: "token already used" }; // last: only a token that passed everything is spent
  return { ok: true, userId: t.userId, runId: t.runId };
}

/**
 * Poll the run's state; when it is over (terminal) call `onEnd` once. `getStatus` returns the status or null when gone.
 * Returns a stop function.
 */
export function watchRunEnd(o: { getStatus: () => Promise<string | null>; isDone: (s: string) => boolean; onEnd: () => void; everyMs?: number }): () => void {
  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    const s = await o.getStatus().catch(() => undefined);
    if (stopped || s === undefined) return;
    if (s === null || o.isDone(s)) {
      stopped = true;
      clearInterval(timer);
      o.onEnd();
    }
  };
  const timer = setInterval(() => void tick(), o.everyMs ?? 2000);
  timer.unref();
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}

