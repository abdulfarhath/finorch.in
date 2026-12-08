"use server";
/** [save rules] on the skill page: one server action, validated in lib/save-rules.ts (trust boundary), RLS via withRequestUser. */
import { revalidatePath } from "next/cache";
import { SKILL_RULES_TERMS as T } from "@orchesh/shared";
import { RulesRefused, saveRules } from "@/lib/save-rules";
import { withRequestUser } from "@/lib/session";

export async function saveRulesAction(input: unknown): Promise<{ version?: number; error?: string }> {
  try {
    const r = await withRequestUser((tx, user) => saveRules(tx, user.id, input));
    revalidatePath("/skills/[subagentId]", "page");
    return { version: r.version };
  } catch (e) {
    if (e instanceof RulesRefused) return { error: e.message };
    console.error("rules: not saved:", e instanceof Error ? e.name : "error");
    return { error: T.failed };
  }
}
