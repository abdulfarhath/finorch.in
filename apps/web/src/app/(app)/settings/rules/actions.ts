"use server";
/** "Check site terms" (B7.7). Input checked with zod here: server actions are public endpoints. */
import { revalidatePath } from "next/cache";
import { fieldErrors } from "@/components/ui/field";
import { checkSite } from "@/lib/legality";
import { withRequestUser } from "@/lib/session";
import type { ActionResult } from "@/lib/settings";
import { zCheckSiteForm } from "./schema";

export async function checkSiteTerms(input: unknown): Promise<ActionResult> {
  const parsed = zCheckSiteForm.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  const res = await withRequestUser((tx, user) => checkSite(tx, user, parsed.data));
  if (!res.ok) return { ok: false, error: res.error };
  revalidatePath("/settings", "layout");
  revalidatePath("/");
  return { ok: true };
}
