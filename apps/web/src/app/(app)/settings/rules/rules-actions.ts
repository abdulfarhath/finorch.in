"use server";
/**
 * Settings › site rules (FX7.3, F-15). Server actions are public endpoints: every input is zod-checked, data is read
 * and written only through withRequestUser (RLS: the user's own rules). Each change is audited, never with a value.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq, isNotNull, rules } from "@orchesh/db";
import { RULES_TERMS as T, zRuleVerdict } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { isGovHost } from "@/lib/gov";
import { RuleError, confirmRule } from "@/lib/rules";
import { withRequestUser } from "@/lib/session";
import { govFillAllowed } from "./gov-flag";

export type RuleResult = { ok: boolean; message: string };

const zConfirm = z.strictObject({ ruleId: z.uuid(), verdict: zRuleVerdict });
const zId = z.uuid();

const refresh = () => {
  revalidatePath("/settings", "layout");
  revalidatePath("/", "layout"); // the chat's rule cards show the answer
};

/** Confirm a waiting proposal with a verdict (allow / human / stop). Deny is "stop". */
export async function confirmProposal(input: unknown): Promise<RuleResult> {
  const p = zConfirm.safeParse(input);
  if (!p.success) return { ok: false, message: T.unknownRule };
  try {
    await withRequestUser(async (tx, user) => {
      const [row] = await tx.select({ domain: rules.domain }).from(rules).where(eq(rules.id, p.data.ruleId)).limit(1);
      // Government hosts stay "you do it" unless the owner switch is `fill`; the AI never proposes anything else there.
      const verdict = row && isGovHost(row.domain) && !govFillAllowed() ? "human" : p.data.verdict;
      await confirmRule(tx, user, p.data.ruleId, verdict);
    });
  } catch (e) {
    if (e instanceof RuleError) return { ok: false, message: e.message };
    throw e;
  }
  refresh();
  return { ok: true, message: T.saved };
}

/** Change the verdict of a rule the user already confirmed. */
export async function changeVerdict(input: unknown): Promise<RuleResult> {
  const p = zConfirm.safeParse(input);
  if (!p.success) return { ok: false, message: T.unknownRule };
  const res = await withRequestUser(async (tx, user): Promise<RuleResult> => {
    const [row] = await tx.select({ domain: rules.domain }).from(rules).where(eq(rules.id, p.data.ruleId)).limit(1);
    if (!row) return { ok: false, message: T.unknownRule };
    if (isGovHost(row.domain) && !govFillAllowed()) return { ok: false, message: T.govFixed };
    const [done] = await tx
      .update(rules)
      .set({ verdict: p.data.verdict, approvedBy: user.id, approvedAt: new Date(), reviewNeeded: false })
      .where(and(eq(rules.id, p.data.ruleId), isNotNull(rules.approvedAt)))
      .returning({ id: rules.id, domain: rules.domain, action: rules.action });
    if (!done) return { ok: false, message: T.unknownRule };
    await auditAs(tx, { userId: user.id, actor: "user" }, "rule.change", done.id, `${done.domain} · ${done.action} · ${p.data.verdict}`);
    return { ok: true, message: T.saved };
  });
  if (res.ok) refresh();
  return res;
}

/** Remove a rule (confirmed or waiting). The AI asks again the next time the site comes up. */
export async function removeRule(input: unknown): Promise<RuleResult> {
  const id = zId.safeParse(input);
  if (!id.success) return { ok: false, message: T.unknownRule };
  const res = await withRequestUser(async (tx, user): Promise<RuleResult> => {
    const [gone] = await tx.delete(rules).where(eq(rules.id, id.data)).returning({ id: rules.id, domain: rules.domain, action: rules.action });
    if (!gone) return { ok: false, message: T.unknownRule };
    await auditAs(tx, { userId: user.id, actor: "user" }, "rule.remove", gone.id, `${gone.domain} · ${gone.action}`);
    return { ok: true, message: T.removed };
  });
  if (res.ok) refresh();
  return res;
}
