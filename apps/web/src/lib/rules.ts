/** Site legality rules (R9): the user confirms the AI's proposal once; the confirmed verdict is the rule. */
import { and, eq, isNull, rules, type Tx } from "@orchesh/db";
import type { RuleVerdict } from "@orchesh/shared";
import { auditAs } from "./audit";

export class RuleError extends Error {}

/**
 * Sets the user's verdict on a proposed rule (B7.7 `checkSite`), marks it approved, and audits it.
 * Only an open proposal can be confirmed: a rule that is already confirmed, or whose terms changed since
 * (review_needed), needs a new "Check site terms" first, so an old chat card can
 * never approve terms the user has not seen. Runs in the caller's withUser tx (RLS: own rules only).
 */
export async function confirmRule(tx: Tx, user: { id: string }, ruleId: string, verdict: RuleVerdict) {
  const [row] = await tx.update(rules)
    .set({ verdict, approvedBy: user.id, approvedAt: new Date(), reviewNeeded: false })
    .where(and(eq(rules.id, ruleId), isNull(rules.approvedAt), eq(rules.reviewNeeded, false)))
    .returning({ id: rules.id, domain: rules.domain, action: rules.action, termsHash: rules.termsHash });
  if (!row) {
    const [have] = await tx.select({ approvedAt: rules.approvedAt, reviewNeeded: rules.reviewNeeded })
      .from(rules).where(eq(rules.id, ruleId)).limit(1);
    if (!have) throw new RuleError("Rule not found.");
    if (have.reviewNeeded) throw new RuleError("The site's terms changed. Check the site again in Settings → Site rules.");
    throw new RuleError("This rule is already confirmed. To change it, check the site again in Settings → Site rules.");
  }
  await auditAs(tx, { userId: user.id, actor: "user" }, "rule.confirm", row.id,
    `${row.domain} · ${row.action} · ${verdict}${row.termsHash ? "" : " · decided by the owner without a terms text"}`);
  return row;
}
