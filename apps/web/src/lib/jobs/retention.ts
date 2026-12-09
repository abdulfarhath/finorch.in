/**
 * Retention job (B9.1, F-17: no retention classes, no legal hold, no hash chain). First deletes work sessions past
 * `delete_after` whole (`deleteSessionCascade`), then deletes rows whose `delete_after`
 * has passed in every table that has that column (run_jwt_uses, page_text_hashes; work sessions in FX1.2). Tables
 * and foreign keys are read from the catalog, so a new table is covered without a code change:
 *   - children before parents (topological order over the foreign keys);
 *   - a row that is still referenced by any row is kept (FX9.1 deletes a work session with everything under it);
 *   - batches of BATCH rows, one transaction each; blob keys (evidence, teach traces, skill files) go to
 *     `blob_deletes` in that transaction, and the blobs are deleted after it commits. A key stays in `blob_deletes`
 *     until its delete succeeds, so a failed delete is retried on the next run;
 *   - one audit row per user and table per batch, with counts only;
 *   - last, blobs older than a day that no row points to (blob written, row insert rolled back) are deleted.
 * Runs on the jobs pool (BYPASSRLS, A-16).
 */
import { SessionError, and, asc, audit, blobDeletes, deleteSessionCascade, eq, evidence, expireChatValues, gt, inArray, keysInStoredFiles, purgeDue, sql, storedFiles, trailCutoff, TRAIL_RETENTION_DAYS, workSessions, type Db } from "@orchesh/db";
import { blobStoreFromEnv, type BlobStore } from "@orchesh/vault";

const BATCH = 1000;
/** Per table per run; the rest waits for the next run. */
const MAX_BATCHES = 50;
/** Users are deleted only by account deletion (lib/account.ts). */
const SKIP = new Set(["users"]);
/** SQL (over the deleted row) for the blob key a row points to. Keys: evidence `u/<user>/r/…`, session files `u/<user>/s/…`. */
const BLOB_KEY: Record<string, string> = {
  evidence: "s3_key",
  stored_files: "s3_key", // feature #8: no delete_after column (purgeStoredFiles below), listed for the orphan sweep and the blob outbox
  session_files: "s3_key",
  teach_sessions: "trace_key",
  skill_files: "'u/' || user_id || '/skills/' || skill_id || '/' || path", // packages/db/src/skills.ts blobKey
};
/** The key shapes of BLOB_KEY. The orphan sweep never touches a key outside them. */
const SWEEP_KEY = /^u\/[^/]+\/(r|s|skills|teach)\//;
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
    having bool_or(a.attname = 'delete_after') and bool_or(a.attname = 'id')`);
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

/** One batch delete: expired and not referenced by any row. Returns owner and blob key per deleted row. */
function deleteSql(t: { name: string; owned: boolean }, fks: Fk[]) {
  const on = (f: Fk, child: string, parent: string) =>
    f.child_cols.map((c, i) => `${parent}.${q(f.parent_cols[i]!)} = ${child}.${q(c)}`).join(" and ");
  const kept = fks.filter((f) => f.parent === t.name).map((f) => `and not exists (select 1 from ${q(f.child)} c where ${on(f, "c", "x")})`);
  return sql.raw(`
    delete from ${q(t.name)} where id in (
      select x.id from ${q(t.name)} x
      where x.delete_after < now()
      ${kept.join("\n      ")}
      limit ${BATCH} for update skip locked)
    returning ${t.owned ? "user_id::text" : "null::text"} as user_id, ${BLOB_KEY[t.name] ? `(${BLOB_KEY[t.name]})::text` : "null::text"} as blob`);
}

type Deleted = { user_id: string | null; blob: string | null };

/**
 * Feature #8 (D-dl-a-1): stored files that are `purgeDue` (expired, or soft-deleted longer than the undo window) are
 * deleted, one batch per transaction. A blob is queued for deletion only when no other stored_files row and no evidence
 * row still uses the same key (evidence is the proof of filing and keeps its own retention).
 */
async function purgeStoredFiles(db: Db): Promise<number> {
  let total = 0;
  for (let b = 0; b < MAX_BATCHES; b++) {
    const n = await db.transaction(async (tx) => {
      const due = await tx.select({ id: storedFiles.id }).from(storedFiles).where(purgeDue()).limit(BATCH);
      if (!due.length) return 0;
      const rows = await tx.delete(storedFiles).where(inArray(storedFiles.id, due.map((d) => d.id)))
        .returning({ userId: storedFiles.userId, key: storedFiles.s3Key, evidenceId: storedFiles.evidenceId });
      // M1 (D-dl-fix2-1): the evidence copy of a kept download goes with its file (same blob key), or the bytes would stay reachable.
      const twins = rows.flatMap((r) => (r.evidenceId ? [r.evidenceId] : []));
      if (twins.length) await tx.delete(evidence).where(and(inArray(evidence.id, twins), eq(evidence.kind, "download")));
      const keys = [...new Set(rows.map((r) => r.key))];
      const usedFiles = keys.length ? await tx.select({ k: storedFiles.s3Key }).from(storedFiles).where(inArray(storedFiles.s3Key, keys)) : [];
      const usedEvidence = keys.length ? await tx.select({ k: evidence.s3Key }).from(evidence).where(inArray(evidence.s3Key, keys)) : [];
      const usedByOthers = [...usedFiles, ...usedEvidence];
      const used = new Set(usedByOthers.map((r) => r.k));
      const free = keys.filter((k) => !used.has(k));
      if (free.length) await tx.insert(blobDeletes).values(free.map((key) => ({ key }))).onConflictDoNothing();
      const perUser = new Map<string, number>();
      for (const r of rows) perUser.set(r.userId, (perUser.get(r.userId) ?? 0) + 1);
      for (const [userId, count] of perUser) await audit(tx, { userId, actor: "system", action: "retention.delete", target: "stored_files", detail: `${count} rows` });
      return rows.length;
    });
    total += n;
    if (n < BATCH) break;
  }
  return total;
}

/** Deletes the blobs listed in `blob_deletes`; a key leaves the table only when its delete succeeded. Returns the failures. */
async function drainBlobDeletes(db: Db, blobs: BlobStore) {
  let failed = 0;
  let after = "00000000-0000-0000-0000-000000000000";
  for (;;) {
    const rows = await db.select({ id: blobDeletes.id, key: blobDeletes.key }).from(blobDeletes)
      .where(gt(blobDeletes.id, after)).orderBy(asc(blobDeletes.id)).limit(BATCH);
    const done: string[] = [];
    // Feature #8: a key a live stored_files row still points to (evidence expired first) is not deleted; only its outbox row goes.
    const held = rows.length ? await keysInStoredFiles(db, rows.map((r) => r.key)) : new Set<string>();
    for (const r of rows) {
      if (held.has(r.key)) { done.push(r.id); continue; }
      await blobs.delete(r.key).then(() => done.push(r.id), () => failed++);
    }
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
 * Work sessions past `delete_after` (`session_retention_days` after the last change, default 90): each one is deleted
 * whole by `deleteSessionCascade` in its own transaction; its blob keys go to `blob_deletes` in that transaction.
 * A session with a live run is skipped (retried next run). Returns how many were deleted.
 */
async function deleteExpiredSessions(db: Db): Promise<number> {
  let n = 0;
  const due = await db.select({ id: workSessions.id, userId: workSessions.userId }).from(workSessions)
    .where(sql`${workSessions.deleteAfter} < now()`).orderBy(asc(workSessions.deleteAfter)).limit(BATCH);
  for (const s of due) {
    try {
      await db.transaction(async (tx) => {
        const { keys } = await deleteSessionCascade(tx, { id: s.userId }, s.id);
        if (keys.length) await tx.insert(blobDeletes).values(keys.map((key) => ({ key }))).onConflictDoNothing();
      });
      n++;
    } catch (e) {
      if (e instanceof SessionError) continue; // live run: next time; not found: someone deleted it first
      console.error(`jobs: retention session delete stopped: ${e instanceof Error ? e.name : "error"}`);
    }
  }
  return n;
}

/**
 * Lane rules #11: run trail rows older than the user's `trailRetentionDays` (default 90; 0 = only while the run exists,
 * nothing deleted here). One pass per distinct setting; batches of BATCH. Returns how many rows were deleted.
 */
export async function deleteExpiredTrails(db: Db, now = new Date()): Promise<number> {
  const { rows: settings } = await db.execute<{ d: number | null }>(sql`
    select distinct (case when (settings->>'trailRetentionDays') ~ '^[0-9]{1,5}$' then (settings->>'trailRetentionDays')::int end) as d from users`);
  let n = 0;
  for (const { d } of settings) {
    const cutoff = trailCutoff(d ?? undefined, now, TRAIL_RETENTION_DAYS);
    if (!cutoff) continue;
    const who = d === null
      ? sql`not coalesce((u.settings->>'trailRetentionDays') ~ '^[0-9]{1,5}$', false)`
      : sql`(u.settings->>'trailRetentionDays') ~ '^[0-9]{1,5}$' and (u.settings->>'trailRetentionDays')::int = ${d}`;
    for (let b = 0; b < MAX_BATCHES; b++) {
      const { rows } = await db.execute<{ id: string }>(sql`
        delete from run_trail where id in (
          select t.id from run_trail t join users u on u.id = t.user_id
          where t.at < ${cutoff.toISOString()}::timestamptz and ${who} limit ${BATCH})
        returning id`);
      n += rows.length;
      if (rows.length < BATCH) break;
    }
  }
  return n;
}

export async function retentionJob(db: Db): Promise<string> {
  const { tables, fks } = await catalog(db);
  const blobs = blobStoreFromEnv();
  const totals: string[] = [];
  const sessionsDeleted = await deleteExpiredSessions(db).catch((e: unknown) => {
    console.error(`jobs: retention sessions stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  if (sessionsDeleted) totals.push(`work_sessions ${sessionsDeleted}`);
  // Shortcut 287: values waiting in a chat for its next run expire with the chat's retention or after 30 days.
  const chatValuesDeleted = await expireChatValues(db).catch((e: unknown) => {
    console.error(`jobs: retention chat values stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  if (chatValuesDeleted) totals.push(`chat_values ${chatValuesDeleted}`);
  const filesPurged = await purgeStoredFiles(db).catch((e: unknown) => {
    console.error(`jobs: retention stored files stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  if (filesPurged) totals.push(`stored_files ${filesPurged}`);
  const trailsDeleted = await deleteExpiredTrails(db).catch((e: unknown) => {
    console.error(`jobs: retention trails stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  if (trailsDeleted) totals.push(`run_trail ${trailsDeleted}`);
  for (const name of order(tables.map((t) => t.name), fks)) {
    const t = tables.find((x) => x.name === name)!;
    const stmt = deleteSql(t, fks);
    let total = 0;
    try {
      for (let b = 0; b < MAX_BATCHES; b++) {
        const n = await db.transaction(async (tx) => {
          const { rows } = await tx.execute<Deleted>(stmt);
          const perUser = new Map<string, number>();
          for (const r of rows) if (r.user_id) perUser.set(r.user_id, (perUser.get(r.user_id) ?? 0) + 1);
          const keys = [...new Set(rows.flatMap((r) => (r.blob ? [r.blob] : [])))];
          if (keys.length) await tx.insert(blobDeletes).values(keys.map((key) => ({ key }))).onConflictDoNothing();
          for (const [userId, count] of perUser) {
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
  // After the commits: a blob is never deleted for a row that still exists. Also retries earlier failures.
  const failedBlobs = await drainBlobDeletes(db, blobs);
  const swept = await sweepOrphans(db, blobs).catch((e: unknown) => {
    console.error(`jobs: retention orphan sweep stopped: ${e instanceof Error ? e.name : "error"}`);
    return 0;
  });
  return `deleted ${totals.join(", ") || "nothing"}${failedBlobs ? `; ${failedBlobs} blob deletes failed, retried next run` : ""}${swept ? `; swept ${swept} orphan blobs` : ""}`;
}
