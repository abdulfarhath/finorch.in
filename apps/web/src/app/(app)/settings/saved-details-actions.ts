"use server";
/**
 * CORE2-1b (D-core2-1b4): Settings › Profile › saved details. Server actions are public endpoints: the name is
 * zod-checked, every row is read and written only through withRequestUser (RLS: the caller's own profile values).
 * A new value takes the user's own write path (saveProfileValues: the name's validator, no password). Audit rows hold
 * value names only, never a value.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { forgetProfileValue } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";
import { saveProfileValues } from "@/lib/sessions";

export type SavedResult = { ok: boolean; message: string };

const zName = z.string().regex(/^profile\.[a-z][a-z0-9_]{0,59}$/);
const zValue = z.string().min(1).max(500);

/** Replaces one saved detail with a new value (checked by its name's validator). */
export async function changeSavedDetail(name: unknown, value: unknown): Promise<SavedResult> {
  const n = zName.safeParse(name);
  const v = zValue.safeParse(typeof value === "string" ? value.trim() : value);
  if (!n.success) return { ok: false, message: "Unknown detail." };
  if (!v.success) return { ok: false, message: "Enter a value." };
  const r = await withRequestUser((tx, user) => saveProfileValues(tx, user, { [n.data]: { value: v.data } }));
  revalidatePath("/settings");
  return r.filled.length ? { ok: true, message: "Saved." } : { ok: false, message: r.errors[0]?.error ?? "Not saved." };
}

/** Forgets one saved detail (its vault row goes with it). */
export async function forgetSavedDetail(name: unknown): Promise<SavedResult> {
  const n = zName.safeParse(name);
  if (!n.success) return { ok: false, message: "Unknown detail." };
  const gone = await withRequestUser(async (tx, user) => {
    const ok = await forgetProfileValue(tx, user.id, n.data);
    if (ok) await auditAs(tx, { userId: user.id, actor: "user" }, "profile.value.forget", user.id, n.data);
    return ok;
  });
  revalidatePath("/settings");
  return gone ? { ok: true, message: "Forgotten." } : { ok: false, message: "That detail is not saved any more." };
}
