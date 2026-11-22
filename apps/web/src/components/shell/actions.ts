"use server";
/** Right panel "allow / deny" on a proposed site rule (F-15). Server actions are public: input checked with zod. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHELL_TERMS } from "@orchesh/shared";
import { RuleError, confirmRule } from "@/lib/rules";
import { withRequestUser } from "@/lib/session";

const zInput = z.strictObject({ ruleId: z.uuid(), choice: z.enum(["allow", "deny"]) });

export async function answerRule(input: unknown): Promise<{ error?: string }> {
  const p = zInput.safeParse(input);
  if (!p.success) return { error: SHELL_TERMS.ruleUnreadable };
  try {
    // deny = stop: the AI never acts on the site for this action (R9).
    await withRequestUser((tx, user) => confirmRule(tx, user, p.data.ruleId, p.data.choice === "allow" ? "allow" : "stop"));
  } catch (e) {
    if (e instanceof RuleError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}
