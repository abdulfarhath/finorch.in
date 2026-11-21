/**
 * Retention job (B9.1, docs/11 §6, docs/10 §0, A-14). Deletes rows whose `delete_after` has passed and
 * `legal_hold` is false, in every table that has both columns. Tables and foreign keys are read from the
 * catalog, so a new table is covered without a code change:
 *   - children before parents (topological order over the foreign keys);
 *   - a row that is still referenced by any row (a child kept longer, e.g. evidence of an old run) is kept;
 *   - batches of BATCH rows, one transaction each; blobs (documents, evidence, consents, teach traces,
 *     skill files) are deleted only after that transaction commits;
 *   - one audit row per user and table per batch, with counts only.
 * Runs on the jobs pool (BYPASSRLS, A-16).
 */
import { audit, sql, type Db } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";

const BATCH = 1000;
/** Per table per run; the rest waits for the next run. */
const MAX_BATCHES = 50;
/** Account deletion is its own flow (all of a user's rows at once), not a retention date. */
const SKIP = new Set(["users"]);
// shortcut: legal_hold is per row and not inherited (a hold on a client does not keep its runs or evidence) — upgrade: one hold function that sets legal_hold on every row of a client or run
// shortcut: expired audit_log rows are deleted from the start of the chain, so verifyAuditChain then fails at the first kept row (its prev_hash is gone) — upgrade: keep a per-user chain anchor (last deleted hash) and start verification from it
/** SQL (over the deleted row) for the blob key a row points to. Keys: documents/consents `u/<user>/c/…`, evidence `u/<user>/r/…`. */
const BLOB_KEY: Record<string, string> = {
  documents: "s3_key",
  consents: "s3_key",
  evidence: "s3_key",
  teach_sessions: "trace_key",
  skill_files: "'u/' || user_id || '/skills/' || skill_id || '/' || path", // packages/db/src/skills.ts blobKey
};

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

/** One batch delete: expired, not on hold, not referenced by any row. Returns owner and blob key per deleted row. */
function deleteSql(t: { name: string; owned: boolean }, fks: Fk[]) {
  const kept = fks.filter((f) => f.parent === t.name).map((f) =>
    `and not exists (select 1 from ${q(f.child)} c where ${f.child_cols.map((c, i) => `c.${q(c)} = x.${q(f.parent_cols[i]!)}`).join(" and ")})`);
  return sql.raw(`
    delete from ${q(t.name)} where id in (
      select x.id from ${q(t.name)} x
      where x.delete_after < now() and not x.legal_hold
      ${kept.join("\n      ")}
      limit ${BATCH} for update skip locked)
    returning ${t.owned ? "user_id::text" : "null::text"} as user_id, ${BLOB_KEY[t.name] ? `(${BLOB_KEY[t.name]})::text` : "null::text"} as blob`);
}

export async function retentionJob(db: Db): Promise<string> {
  const { tables, fks } = await catalog(db);
  const blobs = blobStoreFromEnv();
  const totals: string[] = [];
  let failedBlobs = 0;
  for (const name of order(tables.map((t) => t.name), fks)) {
    const t = tables.find((x) => x.name === name)!;
    const stmt = deleteSql(t, fks);
    let total = 0;
    try {
      for (let b = 0; b < MAX_BATCHES; b++) {
        const rows = await db.transaction(async (tx) => {
          const { rows } = await tx.execute<{ user_id: string | null; blob: string | null }>(stmt);
          const perUser = new Map<string, number>();
          for (const r of rows) if (r.user_id) perUser.set(r.user_id, (perUser.get(r.user_id) ?? 0) + 1);
          for (const [userId, n] of perUser) {
            await audit(tx, { userId, actor: "system", action: "retention.delete", target: name, detail: `${n} rows` });
          }
          return rows;
        });
        // After commit: a blob is never deleted for a row that still exists.
        for (const r of rows) {
          if (!r.blob) continue;
          // shortcut: a failed blob delete is only counted and logged, never retried (orphan blob) — upgrade: a pending-deletes table retried by this job
          await blobs.delete(r.blob).catch(() => void failedBlobs++);
        }
        total += rows.length;
        if (rows.length < BATCH) break;
      }
    } catch (e) {
      // e.g. a child row inserted between the check and the delete; the next run tries again.
      console.error(`jobs: retention ${name} stopped: ${e instanceof Error ? e.name : "error"}`);
    }
    if (total) totals.push(`${name} ${total}`);
  }
  // shortcut: orphan blobs (blob written, row insert rolled back: SHORTCUTS rows 35, 42, 53) are not swept, BlobStore has no list — upgrade: add list(prefix) to BlobStore and delete keys under u/<user>/{c,r,skills}/ with no row
  return `deleted ${totals.join(", ") || "nothing"}${failedBlobs ? `; ${failedBlobs} blob deletes failed` : ""}`;
}
