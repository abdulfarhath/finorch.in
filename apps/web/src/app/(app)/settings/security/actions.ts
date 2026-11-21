"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { AccountError, deleteAccount } from "@/lib/account";
import { auditAs } from "@/lib/audit";
import { getAuth } from "@/lib/auth";
import { requireUser, withRequestUser } from "@/lib/session";
import { DELETE_WORD } from "./delete-word";

export type DeleteResult = { error?: string; fieldErrors?: Record<string, string> };

const zDelete = z.object({
  password: z.string().min(1, "Enter your password.").max(200),
  confirm: z.string().trim().refine((v) => v === DELETE_WORD, `Type ${DELETE_WORD} to confirm.`),
});

/** Delete the signed-in user's account: password re-check, typed confirmation, then lib/account.ts. */
export async function deleteMyAccount(_prev: DeleteResult, form: FormData): Promise<DeleteResult> {
  const p = zDelete.safeParse({ password: form.get("password"), confirm: form.get("confirm") });
  if (!p.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of p.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { fieldErrors };
  }
  const user = await requireUser();
  const h = await headers();
  // shortcut: the password re-check has no rate limit of its own (it needs a live session) — upgrade: count failures per user and lock like two_factors.locked_until.
  const ok = await getAuth().api.verifyPassword({ body: { password: p.data.password }, headers: h }).then((r) => r.status, () => false);
  if (!ok) return { fieldErrors: { password: "Password is wrong." } };

  try {
    await deleteAccount(user.id);
  } catch (e) {
    if (!(e instanceof AccountError)) throw e;
    await withRequestUser((tx) => auditAs(tx, { userId: user.id, actor: "user" }, "account.delete.blocked"));
    return { error: e.message };
  }
  // The session rows are gone; this only clears the cookies.
  await getAuth().api.signOut({ headers: h }).catch(() => undefined);
  redirect("/login");
}
