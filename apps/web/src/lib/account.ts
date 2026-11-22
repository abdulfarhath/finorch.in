/**
 * Account deletion (docs/11 §6, F-17). No retention classes and no legal hold: everything of the user is deleted
 * now, in one transaction, children before parents over the foreign keys, then the `users` row. Blob keys under
 * `u/<userId>/` go to the `blob_deletes` outbox in that transaction and are deleted after it commits; a failed
 * blob delete is retried by the retention job. Server only.
 *
 * Runs on the jobs role: the app role cannot delete `users` or `audit_log` (migration 0001). Every statement here is
 * filtered by the one user id the caller took from the session.
 */
import { blobDeletes, inArray, sql } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { dbFor } from "./db";

/** A reason the account cannot be deleted now; the message is shown to the user. */
export class AccountError extends Error {}

type Fk = { child: string; parent: string; child_cols: string[]; parent_cols: string[] };

const q = (id: string) => `"${id.replace(/"/g, '""')}"`;

/** Tables with a `user_id` column, children before parents over the foreign keys (as lib/jobs/retention.ts orders its deletes). */
function deleteOrder(names: string[], fks: Fk[]) {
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

export type DeleteSummary = { deleted: number; blobs: number };

/** Deletes the account in one transaction. Throws AccountError, and deletes nothing, while a run is still live. */
export async function deleteAccount(userId: string): Promise<DeleteSummary> {
  const db = dbFor("JOBS_DATABASE_URL");
  const blobs = blobStoreFromEnv();

  const result = await db.transaction(async (tx) => {
    // Lock the user row: a concurrent insert of a row for this user waits, then fails on its foreign key.
    await tx.execute(sql`select 1 from users where id = ${userId} for update`);
    const { rows: [block] } = await tx.execute<{ live: boolean }>(sql`
      select exists (select 1 from runs where user_id = ${userId} and status not in ('done', 'failed', 'stopped')) as live`);
    if (block?.live) throw new AccountError("A run is still open. Stop every open run first, then delete the account.");

    const { rows: tables } = await tx.execute<{ name: string }>(sql`
      select c.relname as name from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p')`);
    const { rows: fks } = await tx.execute<Fk>(sql`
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

    let deleted = 0;
    for (const t of deleteOrder(tables.map((t) => t.name), fks)) {
      const r = await tx.execute(sql`delete from ${sql.identifier(t)} where user_id = ${userId}`);
      deleted += r.rowCount ?? 0;
    }
    // better-auth password-reset tokens store the user id as value; they would expire, but go now.
    await tx.execute(sql`delete from verifications where value = ${userId}`);
    await tx.execute(sql`delete from users where id = ${userId}`);

    // Every blob of the user lives under u/<userId>/.
    const found: string[] = [];
    for await (const o of blobs.list(`u/${userId}/`)) found.push(o.key);
    for (let i = 0; i < found.length; i += 1000) {
      await tx.insert(blobDeletes).values(found.slice(i, i + 1000).map((key) => ({ key }))).onConflictDoNothing();
    }
    return { keys: found, deleted };
  });

  // After the commit, so a blob is never deleted for a row that still exists. What fails stays in the outbox.
  const done: string[] = [];
  for (const key of result.keys) await blobs.delete(key).then(() => done.push(key), () => undefined);
  for (let i = 0; i < done.length; i += 1000) {
    await db.delete(blobDeletes).where(inArray(blobDeletes.key, done.slice(i, i + 1000))).catch(() => undefined);
  }
  // Id and counts only, no PII.
  console.log(`account: deleted user ${userId}: ${result.deleted} rows, ${result.keys.length} blobs (${result.keys.length - done.length} left for the retention job)`);
  return { deleted: result.deleted, blobs: result.keys.length };
}
