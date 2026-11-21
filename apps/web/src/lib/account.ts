/**
 * Account deletion (docs/11 §6, retention class `account` = "until account deletion"). Deletes every row the
 * user owns, the user row, and the user's blobs. Server only.
 *
 * Runs on the jobs role: the app role cannot delete `users`, `audit_log` or `audit_anchors` (migrations 0001,
 * 0006). Every statement here is filtered by the one user id the caller took from the session.
 */
import { blobDeletes, inArray, sql } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { dbFor } from "./db";

/** A reason the account cannot be deleted now; the message is shown to the user. */
export class AccountError extends Error {}

type Fk = { child: string; parent: string };

/** Tables with a `user_id` column, children before parents over the foreign keys (as lib/jobs/retention.ts orders its deletes). */
function deleteOrder(names: string[], fks: Fk[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  const visit = (t: string) => {
    if (seen.has(t)) return;
    seen.add(t);
    for (const f of fks) if (f.parent === t && f.child !== t) visit(f.child);
    out.push(t);
  };
  for (const t of [...names].sort()) visit(t);
  return out;
}

/**
 * Deletes the account in one transaction. Throws AccountError, and deletes nothing, while a client or run of
 * the user is on legal hold or a run is still live. Blob keys go to the `blob_deletes` outbox in that
 * transaction (A-58) and are deleted after the commit; a failed blob delete is retried by the retention job.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const db = dbFor("JOBS_DATABASE_URL");
  const blobs = blobStoreFromEnv();

  const keys = await db.transaction(async (tx) => {
    // Lock the user row: a concurrent insert of a row for this user waits, then fails on its foreign key.
    await tx.execute(sql`select 1 from users where id = ${userId} for update`);
    const { rows: [block] } = await tx.execute<{ held: boolean; live: boolean }>(sql`
      select exists (select 1 from clients where user_id = ${userId} and legal_hold)
          or exists (select 1 from runs where user_id = ${userId} and legal_hold) as held,
        exists (select 1 from runs where user_id = ${userId} and status not in ('done', 'failed', 'stopped')) as live`);
    if (block?.held) throw new AccountError("A client or run is on legal hold. Lift every legal hold first, then delete the account.");
    if (block?.live) throw new AccountError("A run is still open. Stop every open run in the Queue first, then delete the account.");

    const { rows: tables } = await tx.execute<{ name: string }>(sql`
      select c.relname as name from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'user_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p')`);
    const { rows: fks } = await tx.execute<Fk>(sql`
      select cl.relname as child, pl.relname as parent from pg_constraint con
      join pg_class cl on cl.oid = con.conrelid
      join pg_class pl on pl.oid = con.confrelid
      join pg_namespace n on n.oid = cl.relnamespace
      where con.contype = 'f' and n.nspname = 'public'`);
    for (const t of deleteOrder(tables.map((t) => t.name), fks)) {
      await tx.execute(sql`delete from ${sql.identifier(t)} where user_id = ${userId}`);
    }
    await tx.execute(sql`delete from users where id = ${userId}`);

    // Every blob of the user lives under u/<userId>/ (documents, consents, evidence, skill files, teach traces).
    const found: string[] = [];
    for await (const o of blobs.list(`u/${userId}/`)) found.push(o.key);
    for (let i = 0; i < found.length; i += 1000) {
      await tx.insert(blobDeletes).values(found.slice(i, i + 1000).map((key) => ({ key }))).onConflictDoNothing();
    }
    return found;
  });

  // After the commit, so a blob is never deleted for a row that still exists. What fails stays in the outbox.
  const done: string[] = [];
  for (const key of keys) await blobs.delete(key).then(() => done.push(key), () => undefined);
  for (let i = 0; i < done.length; i += 1000) {
    await db.delete(blobDeletes).where(inArray(blobDeletes.key, done.slice(i, i + 1000))).catch(() => undefined);
  }
  // The user's audit chain is gone with the account; this line is the only record left (id only, no PII).
  console.log(`account: deleted user ${userId}, ${keys.length} blobs (${keys.length - done.length} left for the retention job)`);
}
