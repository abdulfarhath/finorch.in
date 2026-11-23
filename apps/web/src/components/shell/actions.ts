"use server";
/** Right panel "allow / deny" on a proposed site rule (F-15). Server actions are public: input checked with zod. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHELL_TERMS } from "@orchesh/shared";
import { siteRuleDecided } from "@/lib/engine/training";
import { RuleError, confirmRule } from "@/lib/rules";
import { runStatusChanged } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";

const zInput = z.strictObject({ ruleId: z.uuid(), choice: z.enum(["allow", "deny"]) });

export async function answerRule(input: unknown): Promise<{ error?: string }> {
  const p = zInput.safeParse(input);
  if (!p.success) return { error: SHELL_TERMS.ruleUnreadable };
  try {
    // deny = stop: the AI never acts on the site for this action (R9).
    const verdict = p.data.choice === "allow" ? "allow" : "stop";
    const moved = await withRequestUser(async (tx, user) => {
      const row = await confirmRule(tx, user, p.data.ruleId, verdict);
      return siteRuleDecided(tx, user, row.domain, verdict); // D-101: a training run waiting for this site goes on / stops
    });
    for (const m of moved) runStatusChanged(m.id, m.status);
  } catch (e) {
    if (e instanceof RuleError) return { error: e.message };
    throw e;
  }
  revalidatePath("/", "layout");
  return {};
}
