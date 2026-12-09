"use server";
/**
 * FIND layer 5: the Skills page's "Merge into..." action. The page's skill is retired (never deleted) and the skill the owner
 * picks stays; its ways of asking move to it (lib/skills/find/merge.ts). Owner check and RLS; one audit row.
 */
import { z } from "zod";
import { FIND_TERMS } from "@orchesh/shared";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";
import { MergeRefused, mergeSkills } from "@/lib/skills/find/merge";

const zMerge = z.strictObject({ dropId: z.uuid(), keepId: z.uuid() });

export async function mergeSkill(input: unknown): Promise<{ ok?: true; kept?: string; error?: string }> {
  const p = zMerge.safeParse(input);
  if (!p.success) return { error: FIND_TERMS.merge.refused };
  try {
    const r = await withRequestUser((tx, user) => mergeSkills(tx, user.id, p.data));
    revalidate("/agents");
    return { ok: true, kept: r.kept };
  } catch (e) {
    if (e instanceof MergeRefused) return { error: FIND_TERMS.merge.refused };
    throw e;
  }
}
