"use server";
/** D-stop: the "Stop before final submit" switch (users.settings.stopFinal). One zod-checked boolean; the merge and the audit row are `setStopFinal` (lib/policy.ts). */
import { z } from "zod";
import { setStopFinal } from "@/lib/policy";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export async function saveStopFinal(input: unknown): Promise<{ ok: boolean }> {
  const parsed = z.boolean().safeParse(input);
  if (!parsed.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    if (!(await setStopFinal(tx, user.id, parsed.data))) return { ok: false };
    revalidate("/settings", "layout");
    return { ok: true };
  });
}
