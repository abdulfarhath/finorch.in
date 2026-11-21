/**
 * Account deletion (docs/11 §6, A-66). Legal retention wins: rows whose retention class has a fixed legal
 * period are kept until their own `delete_after` and then deleted by the retention job (lib/jobs/retention.ts);
 * everything else of the user is deleted now. Server only.
 *
 *   Kept (KEPT_CLASSES): evidence_tax (evidence rows and their blobs), audit (the audit chain, plus its
 *   audit_anchors row), run_logs (tasks, runs, run_steps, gate_events), ai_usage. None of these hold PII outside
 *   the masked evidence itself (audit targets are ids, bind names and counts only, audit.ts).
 *   Deleted now although their class is run_logs (DELETE_NOW): chats and messages (owner decision: chat is not a
 *   filing record) and deadlines (in-app reminders; the reminder job would post new cards to a gone user).
 *
 *   A row the kept rows still point to over a foreign key (a run's task, skill, sub-agent, agent and client) cannot
 *   be deleted without a schema change; it stays as a placeholder: free text cleared (SCRUB), `delete_after` set to
 *   now, so the retention job deletes it as soon as nothing points to it any more. Skill files, PII vault, fields,
 *   documents and consents are never needed by a kept row and always go now.
 *
 *   The `users` row cannot go while kept rows reference it (every owned table has a FK to users). It becomes a
 *   tombstone: email, name and image replaced, `delete_after` = now. Credentials (accounts), sessions, 2FA and
 *   devices are deleted, so nobody can sign in to it, and the email is free for a new sign-up. A users row with
 *   `delete_after` set is a tombstone; live users never have one (class `account` has no default period).
 *   The retention job deletes the tombstone, with its audit anchor, once no row of the user is left.
 *   A user with nothing kept has the users row deleted now.
 *
 * Runs on the jobs role: the app role cannot delete `users`, `audit_log` or `audit_anchors` (migrations 0001,
 * 0006). Every statement here is filtered by the one user id the caller took from the session.
 */
import { audit, blobDeletes, inArray, sql } from "@orchesh/db";
import { blobStoreFromEnv } from "@orchesh/vault";
import { dbFor } from "./db";
import { BLOB_KEY } from "./jobs/retention";

/** A reason the account cannot be deleted now; the message is shown to the user. */
export class AccountError extends Error {}

/** Retention classes with a fixed legal period (docs/11 §6): their rows outlive the account. */
const KEPT_CLASSES = ["evidence_tax", "audit", "run_logs", "ai_usage"];
/** Deleted now even though their class is kept (see the header). */
const DELETE_NOW = new Set(["chats", "messages", "deadlines"]);
/** Kept whatever its class: the start of the user's audit chain (A-58); the retention job deletes it last. */
const ANCHORS = "audit_anchors";
/** Placeholders: free-text columns cleared. Names of agents and sub-agents stay (they say which filing a run was). */
const SCRUB: Record<string, string> = {
  clients: "display_name = 'Deleted client', notes = null, restricted = true",
  agents: "keywords = '{}'",
  subagents: "keywords = '{}', examples = '{}'",
};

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

/** SQL: no row of any table points to row `x` of `table` over a foreign key. */
function unreferenced(table: string, fks: Fk[]) {
  return fks.filter((f) => f.parent === table).map((f) => {
    const on = f.child_cols.map((c, i) => `c.${q(c)} = x.${q(f.parent_cols[i]!)}`).join(" and ");
    return `and not exists (select 1 from ${q(f.child)} c where ${on})`;
  }).join(" ");
}

export type DeleteSummary = { deleted: number; kept: number; placeholders: number; blobs: number; tombstone: boolean };

/**
 * Deletes the account in one transaction. Throws AccountError, and deletes nothing, while a client or run of
 * the user is on legal hold or a run is still live. Blob keys of deleted rows go to the `blob_deletes` outbox in
 * that transaction (A-58) and are deleted after the commit; a failed blob delete is retried by the retention job.
 */
export async function deleteAccount(userId: string): Promise<DeleteSummary> {
  const db = dbFor("JOBS_DATABASE_URL");
  const blobs = blobStoreFromEnv();
  const kept = sql.raw(KEPT_CLASSES.map((c) => `'${c}'`).join(", "));

  const result = await db.transaction(async (tx) => {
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

    const order = deleteOrder(tables.map((t) => t.name), fks);
    let deleted = 0;
    for (const t of order) {
      if (t === ANCHORS) continue;
      // Children first, so what is still referenced here is referenced by a kept row (or a placeholder above it).
      const keep = DELETE_NOW.has(t) ? sql`false` : sql`x.retention_class in (${kept})`;
      const r = await tx.execute(sql`delete from ${sql.identifier(t)} x where x.user_id = ${userId}
        and not (${keep}) ${sql.raw(unreferenced(t, fks))}`);
      deleted += r.rowCount ?? 0;
    }
    let placeholders = 0;
    let left = 0;
    for (const t of order) {
      if (t === ANCHORS) continue;
      const set = SCRUB[t] ? `, ${SCRUB[t]}` : "";
      const r = await tx.execute(sql`update ${sql.identifier(t)} set delete_after = now()${sql.raw(set)}
        where user_id = ${userId} and retention_class not in (${kept})`);
      placeholders += r.rowCount ?? 0;
      const { rows: [c] } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(t)} where user_id = ${userId}`);
      left += c?.n ?? 0;
    }
    // better-auth password-reset tokens store the user id as value; they would expire, but go now.
    await tx.execute(sql`delete from verifications where value = ${userId}`);

    const tombstone = left > 0;
    if (tombstone) {
      // The kept chain ends with the deletion, so it stays verifiable and says why nothing follows.
      const { rows: [a] } = await tx.execute<{ n: number }>(sql`select count(*)::int as n from audit_log where user_id = ${userId}`);
      if (a?.n) {
        await audit(tx, { userId, actor: "user", action: "account.delete", detail: `${deleted} rows deleted, ${left - placeholders} kept, ${placeholders} placeholders` });
      }
      await tx.execute(sql`update users set email = 'deleted-' || id || '@deleted.invalid', name = 'Deleted user', image = null,
        email_verified = false, mfa_enabled = false, delete_after = now() where id = ${userId}`);
    } else {
      // Nothing kept (no runs, no audit rows): only the anchor can be left.
      await tx.execute(sql`delete from audit_anchors where user_id = ${userId}`);
      await tx.execute(sql`delete from users where id = ${userId}`);
    }

    // Every blob of the user lives under u/<userId>/. Blobs a kept row points to (evidence) stay.
    const keep = new Set<string>();
    for (const [t, key] of Object.entries(BLOB_KEY)) {
      const { rows } = await tx.execute<{ k: string | null }>(sql`select (${sql.raw(key)})::text as k from ${sql.identifier(t)} where user_id = ${userId}`);
      for (const r of rows) if (r.k) keep.add(r.k);
    }
    const found: string[] = [];
    for await (const o of blobs.list(`u/${userId}/`)) if (!keep.has(o.key)) found.push(o.key);
    for (let i = 0; i < found.length; i += 1000) {
      await tx.insert(blobDeletes).values(found.slice(i, i + 1000).map((key) => ({ key }))).onConflictDoNothing();
    }
    return { keys: found, deleted, kept: left - placeholders, placeholders, tombstone };
  });

  // After the commit, so a blob is never deleted for a row that still exists. What fails stays in the outbox.
  const done: string[] = [];
  for (const key of result.keys) await blobs.delete(key).then(() => done.push(key), () => undefined);
  for (let i = 0; i < done.length; i += 1000) {
    await db.delete(blobDeletes).where(inArray(blobDeletes.key, done.slice(i, i + 1000))).catch(() => undefined);
  }
  // Id and counts only, no PII.
  console.log(`account: deleted user ${userId}: ${result.deleted} rows, ${result.keys.length} blobs (${result.keys.length - done.length} left for the retention job); `
    + `kept ${result.kept} rows and ${result.placeholders} placeholders until their delete date${result.tombstone ? " (tombstone user row)" : ""}`);
  return { deleted: result.deleted, kept: result.kept, placeholders: result.placeholders, blobs: result.keys.length, tombstone: result.tombstone };
}
