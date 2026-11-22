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

/**
 * Appends one row to the user's plain audit log (F-17: no hash chain) inside the caller's transaction;
 * if the caller's transaction rolls back, the audit row rolls back with it. `seq` orders the rows.
 *
 * PRIVACY: never put field values or PII in `target` or `detail` (R2/R3, docs/11).
 * Use value names (`session.pan`), row ids, statuses and counts only.
 */
export async function audit(tx: Tx, e: AuditEntry): Promise<void> {
  const target = [e.target, e.detail].filter(Boolean).join(" · ") || null;
  await tx.insert(auditLog).values({ userId: e.userId, at: new Date(), actor: e.actor, action: e.action, target });
}
