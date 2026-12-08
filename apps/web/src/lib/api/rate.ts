/**
 * #15: rate limit per API key. Fixed one-minute windows in Postgres (api_rate_windows), so every app process counts
 * the same hits (an in-memory bucket would let N processes allow N times the limit). One upsert per request.
 */
import { sql, type Tx } from "@orchesh/db";

export const RATE_WINDOW_MS = 60_000;

export type RateResult = { ok: boolean; limit: number; remaining: number; resetS: number };

/** Counts one hit of `keyId` in the current window; ok = still within `limit`. Call inside the key owner's tx (RLS). */
export async function hitRate(tx: Tx, a: { userId: string; keyId: string; limit: number; now: Date }): Promise<RateResult> {
  const start = new Date(Math.floor(a.now.getTime() / RATE_WINDOW_MS) * RATE_WINDOW_MS);
  const r = await tx.execute(sql`insert into api_rate_windows (user_id, key_id, window_start, hits) values (${a.userId}, ${a.keyId}, ${start.toISOString()}, 1)
    on conflict (key_id, window_start) do update set hits = api_rate_windows.hits + 1 returning hits`);
  const rows = ((r as unknown as { rows?: { hits: number }[] }).rows ?? (r as unknown as { hits: number }[]));
  const hits = Number(rows[0]?.hits ?? 1);
  const resetS = Math.max(1, Math.ceil((start.getTime() + RATE_WINDOW_MS - a.now.getTime()) / 1000));
  // Old windows of this key go (keeps the table at one or two rows per key).
  if (hits === 1) await tx.execute(sql`delete from api_rate_windows where key_id = ${a.keyId} and window_start < ${start.toISOString()}`);
  return { ok: hits <= a.limit, limit: a.limit, remaining: Math.max(0, a.limit - hits), resetS };
}

export const rateHeaders = (r: RateResult): Record<string, string> => ({
  "x-ratelimit-limit": String(r.limit), "x-ratelimit-remaining": String(r.remaining), "x-ratelimit-reset": String(r.resetS),
});
