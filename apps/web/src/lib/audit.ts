import { audit, type Tx } from "@orchesh/db";

/** Route helper: audits as the signed-in user. Never pass field values or PII in target/detail. */
export const auditAs = (
  tx: Tx,
  who: { userId: string; actor: string },
  action: string,
  target?: string,
  detail?: string,
) => audit(tx, { ...who, action, target, detail });
