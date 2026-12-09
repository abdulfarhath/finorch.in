"use server";
/** D-free: the free-mode switch (users.settings.freeMode). One zod-checked boolean; the merge and the audit row are `setFreeMode` (lib/policy.ts). */
import { z } from "zod";
import { setFreeMode } from "@/lib/policy";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export async function saveFreeMode(input: unknown): Promise<{ ok: boolean }> {
  const parsed = z.boolean().safeParse(input);
  if (!parsed.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    if (!(await setFreeMode(tx, user.id, parsed.data))) return { ok: false };
    revalidate("/settings", "layout");
    return { ok: true };
  });
}
