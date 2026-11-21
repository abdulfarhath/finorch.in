/** Site legality rules (R9): the user confirms the AI's proposal once; the confirmed verdict is the rule. */
import { eq, rules, type Tx } from "@orchesh/db";
import type { RuleVerdict } from "@orchesh/shared";
import { auditAs } from "./audit";

export class RuleError extends Error {}

/**
 * Sets the user's verdict on a proposed rule, marks it approved and reviewed, and audits it.
 * Runs in the caller's withUser tx, so RLS limits it to the user's own rules.
 */
// shortcut: minimal confirm for the chat card (verdict + approval + audit only) — upgrade: B7.7 adds the legality flow (terms hash re-check, review on terms change)
export async function confirmRule(tx: Tx, user: { id: string }, ruleId: string, verdict: RuleVerdict) {
  const [row] = await tx.update(rules)
    .set({ verdict, approvedBy: user.id, approvedAt: new Date(), reviewNeeded: false })
    .where(eq(rules.id, ruleId))
    .returning({ id: rules.id, domain: rules.domain, action: rules.action });
  if (!row) throw new RuleError("Rule not found.");
  await auditAs(tx, { userId: user.id, actor: "user" }, "rule.confirm", row.id, `${row.domain} · ${row.action} · ${verdict}`);
  return row;
}
