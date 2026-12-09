// Drizzle CacheStore on resolver_cache (server side). Rows hold fingerprints only: role, label,
// near text, stable key, row title, position. Never values. Run inside withUser() so RLS shows only this user's rows.
import { resolverCache, type Tx } from "@orchesh/db";
import type { CacheStore, Fingerprint } from "./index.ts";

const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** jsonb read back from the db: keep only the fingerprint fields (role, label, near, key, row, nth). */
function asFingerprint(v: unknown): Fingerprint | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const role = str(o.role);
  if (!role) return undefined;
  const fp: Fingerprint = { role: role as Fingerprint["role"] };
  const label = str(o.label);
  const near = str(o.near);
  const key = str(o.key);
  const row = str(o.row);
  if (label) fp.label = label;
  if (near) fp.near = near;
  // D-145: optional, so rows written before these fields read back unchanged.
  if (key) fp.key = key;
  if (row) fp.row = row;
  const sig = str(o.sig);
  if (sig && sig.length <= 80) fp.sig = sig;
  if (typeof o.nth === "number" && Number.isInteger(o.nth) && o.nth > 0) fp.nth = o.nth;
  return fp;
}

/** Copy of the fingerprint fields, so nothing else on the object reaches the row. */
const clean = (fp: Fingerprint): Fingerprint => asFingerprint(fp) ?? { role: fp.role };

// No drizzle-orm import here: the resolver's drizzle-orm copy differs from @orchesh/db's (peer-dep split),
// so SQL helpers come from the db's own query builder (where-callback operators, upsert by unique key).
export function dbCacheStore(tx: Tx, userId: string): CacheStore {
  const find = (pageSig: string, key: string) =>
    tx.query.resolverCache.findFirst({
      where: (t, { and, eq }) => and(eq(t.userId, userId), eq(t.pageSig, pageSig), eq(t.intent, key)),
    });
  const upsert = (pageSig: string, key: string, set: Partial<typeof resolverCache.$inferInsert>, fingerprint: Fingerprint) =>
    tx
      .insert(resolverCache)
      .values({ userId, pageSig, intent: key, fingerprint, ...set })
      .onConflictDoUpdate({ target: [resolverCache.userId, resolverCache.pageSig, resolverCache.intent], set });

  return {
    async lookup(pageSig, key) {
      const r = await find(pageSig, key);
      if (!r) return undefined;
      if (r.lastFail && !(r.lastOk && r.lastOk > r.lastFail)) return undefined; // stale
      return asFingerprint(r.fingerprint);
    },

    async ok(pageSig, key, fp) {
      // shortcut: hits read then written in the same tx (a concurrent run can lose one count) — upgrade: `hits + 1` in SQL once resolver and db share one drizzle-orm copy
      const r = await find(pageSig, key);
      await upsert(pageSig, key, { fingerprint: clean(fp), hits: (r?.hits ?? 0) + 1, lastOk: new Date() }, clean(fp));
    },

    async fail(pageSig, key) {
      const r = await find(pageSig, key);
      const fp = r && asFingerprint(r.fingerprint);
      if (fp) await upsert(pageSig, key, { lastFail: new Date() }, fp);
    },
  };
}
