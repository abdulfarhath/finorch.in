import { createHash } from "node:crypto";
import { asc, desc, eq, sql } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { auditAnchors, auditLog } from "./schema.ts";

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

/** Hash of the last row the retention job deleted from this user's chain, or null when nothing was deleted. */
const anchorHash = async (tx: Tx, userId: string) => {
  const [a] = await tx.select({ hash: auditAnchors.hash }).from(auditAnchors).where(eq(auditAnchors.userId, userId));
  return a?.hash ?? null;
};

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
  const prevHash = last?.hash ?? (await anchorHash(tx, e.userId)); // no rows left: continue from the anchor
  const target = [e.target, e.detail].filter(Boolean).join(" · ") || null;
  const row = { at: new Date(), actor: e.actor, action: e.action, target };
  await tx.insert(auditLog).values({ userId: e.userId, ...row, prevHash, hash: hashRow(prevHash, row) });
}

/**
 * Retention only: call in the transaction that deleted the user's oldest audit rows, up to and including the
 * row with this seq and hash. The chain then starts at the anchor instead of at null.
 */
export async function moveAuditAnchor(tx: Tx, a: { userId: string; seq: number; hash: string }): Promise<void> {
  await tx.insert(auditAnchors).values(a)
    .onConflictDoUpdate({ target: auditAnchors.userId, set: { seq: a.seq, hash: a.hash, updatedAt: new Date() } });
}

/**
 * Walks the user's chain by seq, starting from the retention anchor when there is one (else from null).
 * Returns the first broken seq, or null when the chain is intact.
 */
export async function verifyAuditChain(tx: Tx, userId: string): Promise<number | null> {
  // shortcut: loads the whole chain into memory — upgrade: page through by seq in batches
  const rows = await tx
    .select({ seq: auditLog.seq, at: auditLog.at, actor: auditLog.actor, action: auditLog.action, target: auditLog.target, prevHash: auditLog.prevHash, hash: auditLog.hash })
    .from(auditLog)
    .where(eq(auditLog.userId, userId))
    .orderBy(asc(auditLog.seq));
  let prev = await anchorHash(tx, userId);
  for (const r of rows) {
    if (r.prevHash !== prev || r.hash !== hashRow(prev, r)) return r.seq;
    prev = r.hash;
  }
  return null;
}
