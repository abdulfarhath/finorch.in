import { createHash } from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { auditLog } from "./schema.ts";

export interface AuditEntry {
  userId: string;
  actor: string;
  action: string;
  target?: string;
  /** Short extra context; stored inside `target` (audit_log has no detail column). */
  detail?: string;
}

const hashRow = (prevHash: string | null, r: { at: Date; actor: string; action: string; target: string | null }) =>
  createHash("sha256")
    .update((prevHash ?? "") + JSON.stringify({ at: r.at.toISOString(), actor: r.actor, action: r.action, target: r.target }))
    .digest("hex");

/**
 * Appends one row to the user's audit hash chain inside the caller's transaction.
 * A per-user transaction-scoped advisory lock serialises writers so the chain cannot fork;
 * if the caller's transaction rolls back, the audit row rolls back with it.
 *
 * PRIVACY: never put field values or PII in `target` or `detail` (R2/R3, docs/11).
 * Use bind names (`client.pan`), row ids, statuses and counts only.
 */
export async function audit(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${"audit:" + e.userId}, 0))`);
  const [last] = await tx
    .select({ hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.userId, e.userId))
    .orderBy(desc(auditLog.seq))
    .limit(1);
  const prevHash = last?.hash ?? null;
  const target = [e.target, e.detail].filter(Boolean).join(" · ") || null;
  const row = { at: new Date(), actor: e.actor, action: e.action, target };
  await tx.insert(auditLog).values({ userId: e.userId, ...row, prevHash, hash: hashRow(prevHash, row) });
}

/** Walks the user's chain by seq. Returns the first broken seq, or null when the chain is intact. */
export async function verifyAuditChain(tx: Tx, userId: string): Promise<number | null> {
  // shortcut: loads the whole chain into memory — upgrade: page through by seq in batches
  const rows = await tx
    .select({ seq: auditLog.seq, at: auditLog.at, actor: auditLog.actor, action: auditLog.action, target: auditLog.target, prevHash: auditLog.prevHash, hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.userId, userId))
    .orderBy(asc(auditLog.seq));
  let prev: string | null = null;
  for (const r of rows) {
    if (r.prevHash !== prev || r.hash !== hashRow(prev, r)) return r.seq;
    prev = r.hash;
  }
  return null;
}
