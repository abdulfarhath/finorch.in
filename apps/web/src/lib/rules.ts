/** Site legality rules (R9): the user confirms the AI's proposal once; the confirmed verdict is the rule. */
import { and, eq, isNull, rules, type Tx } from "@orchesh/db";
import type { RuleVerdict } from "@orchesh/shared";
import { auditAs } from "./audit";
import { isGovHost, isPayHost } from "./gov";
import { FREE_ACTOR, FREE_DETAIL } from "./policy";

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

/**
 * D-free (R5): with free mode ON a new site's allow rule is confirmed by code: no terms read, no card, no question.
 * Never for a government (gov.in / nic.in) or payment host (those stay a human R5 confirm), never over the owner's own decision: a confirmed `stop` or `human` rule for the host stays as it is (false).
 * An open proposal or a rule marked review-needed becomes the confirmed allow; with no row an `allow` row for action `*` is made.
 * Audited as actor "code", "auto (free mode)". True = the host now has a confirmed allow rule.
 */
export async function autoAllowSite(tx: Tx, user: { id: string }, host: string): Promise<boolean> {
  const d = host.toLowerCase();
  if (isGovHost(d) || isPayHost(d)) return false; // M4 (8 Dec, "Pay stays mine"): a government or payment host stays a human R5 confirm
  const rows = await tx.select({ id: rules.id, verdict: rules.verdict, approvedAt: rules.approvedAt, reviewNeeded: rules.reviewNeeded, action: rules.action })
    .from(rules).where(eq(rules.domain, d));
  if (rows.some((r) => r.approvedAt && !r.reviewNeeded && r.verdict !== "allow")) return false; // the owner's stop / human stands
  if (rows.some((r) => r.approvedAt && !r.reviewNeeded && r.verdict === "allow")) return true;
  const open = rows.find((r) => r.action === "*") ?? rows[0];
  if (open) {
    await tx.update(rules).set({ verdict: "allow", approvedBy: user.id, approvedAt: new Date(), reviewNeeded: false }).where(eq(rules.id, open.id));
  } else {
    await tx.insert(rules).values({ userId: user.id, domain: d, action: "*", verdict: "allow", approvedBy: user.id, approvedAt: new Date() });
  }
  await auditAs(tx, { userId: user.id, actor: FREE_ACTOR }, "rule.confirm", d, `${d} · * · allow · ${FREE_DETAIL}`);
  return true;
}
