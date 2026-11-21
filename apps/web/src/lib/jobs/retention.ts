/**
 * Retention job (B9.1, docs/11 §6, docs/10 §0, A-14). Deletes rows whose `delete_after` has passed and
 * `legal_hold` is false, in every table that has both columns. Tables and foreign keys are read from the
 * catalog, so a new table is covered without a code change:
 *   - children before parents (topological order over the foreign keys);
 *   - a row that is still referenced by any row (a child kept longer, e.g. evidence of an old run) is kept;
 *   - legal hold is inherited: a row is kept while a client or run above it (over the foreign keys) is on
 *     hold, so a client hold keeps its fields, documents, tasks, runs, steps, gates and evidence, and a run
 *     hold keeps its children. A user's audit rows are kept while any of the user's clients or runs is on hold;
 *   - audit_log is deleted only from the start of each user's chain, and the hash of the last deleted row
 *     becomes the user's chain anchor in the same transaction, so `verifyAuditChain` still passes;
 *   - batches of BATCH rows, one transaction each; blob keys (documents, evidence, consents, teach traces,
 *     skill files) go to `blob_deletes` in that transaction, and the blobs are deleted after it commits.
 *     A key stays in `blob_deletes` until its delete succeeds, so a failed delete is retried on the next run;
 *   - one audit row per user and table per batch, with counts only;
 *   - deleted accounts (lib/account.ts, A-66): a `users` row with `delete_after` set is a tombstone whose kept rows
 *     (evidence, audit, run logs, AI usage) wait for their own date. Its batches write no audit row (that would
 *     add a new 8-year row to a chain that is being emptied; the log line has the counts). When no audit row of
 *     the user is left its anchor goes, and when no row at all points to it the tombstone goes;
 *   - last, blobs older than a day that no row points to (blob written, row insert rolled back) are deleted.
 * Runs on the jobs pool (BYPASSRLS, A-16).
 */
import { asc, audit, blobDeletes, gt, inArray, moveAuditAnchor, sql, type Db } from "@orchesh/db";
import { blobStoreFromEnv, type BlobStore } from "@orchesh/vault";

const BATCH = 1000;
/** Per table per run; the rest waits for the next run. */
const MAX_BATCHES = 50;
/** Users are deleted only as tombstones of deleted accounts, after every other table (deleteTombstones). */
const SKIP = new Set(["users"]);
/** A hold on a row of these tables also holds every row below it. Both tables have `user_id`. */
const HOLD_ROOTS = ["clients", "runs"];
/** SQL (over the deleted row) for the blob key a row points to. Keys: documents/consents `u/<user>/c/…`, evidence `u/<user>/r/…`. */
export const BLOB_KEY: Record<string, string> = { // also lib/account.ts: blobs of kept rows stay
  documents: "s3_key",
  consents: "s3_key",
  evidence: "s3_key",
  teach_sessions: "trace_key",
  skill_files: "'u/' || user_id || '/skills/' || skill_id || '/' || path", // packages/db/src/skills.ts blobKey
};
/** The key shapes of BLOB_KEY. The orphan sweep never touches a key outside them. */
const SWEEP_KEY = /^u\/[^/]+\/(c|r|skills|teach)\//;
/** An upload writes the blob before its row commits; a blob this young may still get its row. */
const SWEEP_AGE_MS = 24 * 60 * 60 * 1000;

const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

type Fk = { child: string; parent: string; child_cols: string[]; parent_cols: string[] };

async function catalog(db: Db) {
  const { rows: tables } = await db.execute<{ name: string; owned: boolean }>(sql`
    select c.relname as name, bool_or(a.attname = 'user_id') as owned
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    group by c.relname
    having bool_or(a.attname = 'delete_after') and bool_or(a.attname = 'legal_hold') and bool_or(a.attname = 'id')`);
  const { rows: fks } = await db.execute<Fk>(sql`
    select cl.relname as child, pl.relname as parent,
      array(select a.attname from unnest(con.conkey) with ordinality k(n, i)
            join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.n order by k.i)::text[] as child_cols,
      array(select a.attname from unnest(con.confkey) with ordinality k(n, i)
            join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.n order by k.i)::text[] as parent_cols
    from pg_constraint con
    join pg_class cl on cl.oid = con.conrelid
    join pg_class pl on pl.oid = con.confrelid
    join pg_namespace n on n.oid = cl.relnamespace
    where con.contype = 'f' and n.nspname = 'public'`);
  return { tables: tables.filter((t) => !SKIP.has(t.name)), fks };
}

/** Children before parents. A cycle is broken at the table where it is found. */
function order(names: string[], fks: Fk[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string) => {
    if (seen.has(t)) return;
    seen.add(t);
    for (const f of fks) if (f.parent === t && f.child !== t) visit(f.child);
    if (names.includes(t)) out.push(t);
  };
  for (const t of [...names].sort()) visit(t);
  return out;
}

/** Every foreign-key path from `table` up to a hold root. A path through `runs` goes on to its client. */
function holdPaths(table: string, fks: Fk[]) {
  const out: Fk[][] = [];
  const walk = (t: string, path: Fk[]) => {
    for (const f of fks) {
      if (f.child !== t || SKIP.has(f.parent) || f.parent === t || path.some((p) => p.child === f.parent)) continue;
      const next = [...path, f];
      if (HOLD_ROOTS.includes(f.parent)) out.push(next);
      walk(f.parent, next);
    }
  };
  walk(table, []);
  return out;
}

const AUDIT = "audit_log";

/**
 * One batch delete: expired, not on hold (own flag or inherited), not referenced by any row.
 * Returns owner and blob key per deleted row; for audit_log also seq and hash (for the chain anchor).
 */
function deleteSql(t: { name: string; owned: boolean }, fks: Fk[]) {
  const on = (f: Fk, child: string, parent: string) =>
    f.child_cols.map((c, i) => `${parent}.${q(f.parent_cols[i]!)} = ${child}.${q(c)}`).join(" and ");
  const kept = fks.filter((f) => f.parent === t.name).map((f) => `and not exists (select 1 from ${q(f.child)} c where ${on(f, "c", "x")})`);
  const held = holdPaths(t.name, fks).map((path) => {
    const joins = path.slice(1).map((f, i) => `join ${q(f.parent)} h${i + 1} on ${on(f, `h${i}`, `h${i + 1}`)}`);
    return `and not exists (select 1 from ${q(path[0]!.parent)} h0 ${joins.join(" ")} where ${on(path[0]!, "x", "h0")} and h${path.length - 1}.legal_hold)`;
  });
  const isAudit = t.name === AUDIT;
  if (isAudit) {
    // No foreign key ties an audit row to a client or run, so any hold of the user keeps the whole chain.
    for (const r of HOLD_ROOTS) held.push(`and not exists (select 1 from ${q(r)} h where h.user_id = x.user_id and h.legal_hold)`);
    // Only a prefix of the chain: stop at the user's first row that stays.
    held.push(`and not exists (select 1 from ${q(AUDIT)} y where y.user_id = x.user_id and y.seq < x.seq
        and (y.legal_hold or y.delete_after is null or y.delete_after >= now()))`);
  }
  return sql.raw(`
    delete from ${q(t.name)} where id in (
      select x.id from ${q(t.name)} x
      where x.delete_after < now() and not x.legal_hold
      ${[...kept, ...held].join("\n      ")}
      ${isAudit ? "order by x.seq limit " + BATCH + " for update" : "limit " + BATCH + " for update skip locked"})
    returning ${t.owned ? "user_id::text" : "null::text"} as user_id, ${BLOB_KEY[t.name] ? `(${BLOB_KEY[t.name]})::text` : "null::text"} as blob,
      ${isAudit ? "seq::text, hash" : "null::text as seq, null::text as hash"}`);
}

type Deleted = { user_id: string | null; blob: string | null; seq: string | null; hash: string | null };

/** Deletes the blobs listed in `blob_deletes`; a key leaves the table only when its delete succeeded. Returns the failures. */
async function drainBlobDeletes(db: Db, blobs: BlobStore) {
  let failed = 0;
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = await db.select({ id: blobDeletes.id, key: blobDeletes.key }).from(blobDeletes)
      .where(gt(blobDeletes.id, after)).orderBy(asc(blobDeletes.id)).limit(BATCH);
    const done: string[] = [];
    for (const r of rows) await blobs.delete(r.key).then(() => done.push(r.id), () => failed++);
    if (done.length) await db.delete(blobDeletes).where(inArray(blobDeletes.id, done));
    if (rows.length < BATCH) return failed;
    after = rows[rows.length - 1]!.id;
  }
}

/** Deletes blobs older than SWEEP_AGE_MS that no row points to. Returns how many. */
async function sweepOrphans(db: Db, blobs: BlobStore) {
  const referenced = Object.entries(BLOB_KEY).map(([t, key]) => `and not exists (select 1 from ${q(t)} where (${key}) = o.blob_key)`).join(" ");
  const cutoff = Date.now() - SWEEP_AGE_MS;
  let swept = 0;
  let batch: string[] = [];
  const flush = async () => {
    if (!batch.length) return;
    const { rows } = await db.execute<{ blob_key: string }>(
      sql`select o.blob_key from jsonb_array_elements_text(${JSON.stringify(batch)}::jsonb) as o(blob_key) where true ${sql.raw(referenced)}`);
    batch = [];
    for (const r of rows) await blobs.delete(r.blob_key).then(() => swept++, () => undefined); // a failure is found again next run
  };
  for await (const o of blobs.list("u/")) {
    if (!SWEEP_KEY.test(o.key) || o.modified.getTime() > cutoff) continue;
    batch.push(o.key);
    if (batch.length === BATCH) await flush();
  }
  await flush();
  return swept;
}

/**
 * Deleted accounts: the anchor of a chain with no rows left, then each tombstone that nothing points to any more
 * (generic delete over every foreign key to users). Live users have no `delete_after`, so they never match.
 */
async function deleteTombstones(db: Db, fks: Fk[]) {
  await db.execute(sql`delete from audit_anchors a using users u
    where u.id = a.user_id and u.delete_after is not null
      and not exists (select 1 from audit_log l where l.user_id = a.user_id)`);
  const { rows } = await db.execute<Deleted>(deleteSql({ name: "users", owned: false }, fks));
  return rows.length;
}

export async function retentionJob(db: Db): Promise<string> {
  const { tables, fks } = await catalog(db);
  const blobs = blobStoreFromEnv();
  const totals: string[] = [];
  const { rows: gone } = await db.execute<{ id: string }>(sql`select id::text as id from users where delete_after is not null`);
  const tombstones = new Set(gone.map((u) => u.id));
  for (const name of order(tables.map((t) => t.name), fks)) {
    const t = tables.find((x) => x.name === name)!;
    const stmt = deleteSql(t, fks);
    let total = 0;
    try {
      for (let b = 0; b < MAX_BATCHES; b++) {
        const n = await db.transaction(async (tx) => {
          const { rows } = await tx.execute<Deleted>(stmt);
          const perUser = new Map<string, number>();
          const last = new Map<string, { seq: number; hash: string }>(); // audit_log only: last deleted row per user
          for (const r of rows) {
            if (!r.user_id) continue;
            perUser.set(r.user_id, (perUser.get(r.user_id) ?? 0) + 1);
            if (r.seq && r.hash && Number(r.seq) > (last.get(r.user_id)?.seq ?? -1)) last.set(r.user_id, { seq: Number(r.seq), hash: r.hash });
          }
          // Before audit(): with every row of a chain deleted, the next row must link to the anchor.
          for (const [userId, a] of last) await moveAuditAnchor(tx, { userId, ...a });
          const keys = [...new Set(rows.flatMap((r) => (r.blob ? [r.blob] : [])))];
          if (keys.length) await tx.insert(blobDeletes).values(keys.map((key) => ({ key }))).onConflictDoNothing();
          for (const [userId, count] of perUser) {
            if (tombstones.has(userId)) continue;
            await audit(tx, { userId, actor: "system", action: "retention.delete", target: name, detail: `${count} rows` });
          }
          return rows.length;
        });
        total += n;
        if (n < BATCH) break;
      }
    } catch (e) {
      // e.g. a child row inserted between the check and the delete; the next run tries again.
      console.error(`jobs: retention ${name} stopped: ${e instanceof Error ? e.name : "error"}`);
    }
    if (total) totals.push(`${name} ${total}`);
  }
  if (tombstones.size) {
    const n = await deleteTombstones(db, fks).catch((e: unknown) => {
      console.error(`jobs: retention users stopped: ${e instanceof Error ? e.name : "error"}`);
      return 0;
    });
    if (n) totals.push(`users ${n} (deleted accounts)`);
  }
  // After the commits: a blob is never deleted for a row that still exists. Also retries earlier failures.
  const failedBlobs = await drainBlobDeletes(db, blobs);
  const swept = await sweepOrphans(db, blobs).catch((e: unknown) => {
    console.error(`jobs: retention orphan sweep stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  return `deleted ${totals.join(", ") || "nothing"}${failedBlobs ? `; ${failedBlobs} blob deletes failed, retried next run` : ""}${swept ? `; swept ${swept} orphan blobs` : ""}`;
}
