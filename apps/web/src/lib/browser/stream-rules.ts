/** D-srv: the pure rules of the viewer relay (no database, no Next): unit-tested in viewer-token.test.ts. */

/**
 * May this upgrade go through? The checks, in the order that matters: a signed-in user, a token, the token spent by
 * THIS user (claim: one database update, single use, 60 s), then the run is a server run of that user.
 */
export async function mayStream(o: {
  token: string | null;
  userId: string | null;
  claim: (token: string, userId: string) => Promise<{ runId: string } | null>;
  run: (runId: string, userId: string) => Promise<boolean> | boolean;
}): Promise<{ ok: true; userId: string; runId: string } | { ok: false; why: string }> {
  if (!o.userId) return { ok: false, why: "not signed in" };
  if (!o.token) return { ok: false, why: "no token" };
  const t = await o.claim(o.token, o.userId);
  if (!t) return { ok: false, why: "bad token" };
  if (!(await o.run(t.runId, o.userId))) return { ok: false, why: "not a server run of this user" };
  return { ok: true, userId: o.userId, runId: t.runId };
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
