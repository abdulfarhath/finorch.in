"use server";
/**
 * Credits plan: Settings > Credits' one setting, "stop a task above N credits" (users.settings.creditStopAbove). zod-checked
 * here (server actions are public endpoints); the merge and its audit row are in one transaction. No payment action (D6).
 */
import { eq, users } from "@orchesh/db";
import { CREDITS_PAGE_TERMS as T } from "@orchesh/shared";
import { fieldErrors } from "@/components/ui/field";
import { auditAs } from "@/lib/audit";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";
import { zCreditStopForm } from "@/lib/settings";

export type CreditStopResult = { ok: boolean; message: string; fields?: Record<string, string> };

export async function saveCreditStop(input: unknown): Promise<CreditStopResult> {
  const parsed = zCreditStopForm.safeParse(input);
  if (!parsed.success) return { ok: false, message: T.checkField, fields: fieldErrors(parsed.error.issues) };
  return withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row) return { ok: false, message: T.failed };
    await tx.update(users).set({ settings: { ...row.settings, creditStopAbove: parsed.data.creditStopAbove } }).where(eq(users.id, user.id));
    await auditAs(tx, { userId: user.id, actor: "user" }, "settings.credit_stop", user.id, `stop above ${parsed.data.creditStopAbove}`);
    revalidate("/settings/credits");
    return { ok: true, message: T.saved };
  });
}
