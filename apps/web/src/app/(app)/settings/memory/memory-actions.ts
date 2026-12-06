"use server";
/**
 * M5 D6: Settings › What Orchesh remembers. Server actions are public endpoints: ids are zod-checked, rows are read and
 * deleted only through withRequestUser (RLS: the caller's own rules). Audit rows hold ids and the scope, never the text.
 */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { forgetAllMemories, forgetMemory } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";

export type MemoryResult = { ok: boolean; message: string };

const zId = z.uuid();

/** Deletes one rule. */
export async function forgetRule(id: unknown): Promise<MemoryResult> {
  const p = zId.safeParse(id);
  if (!p.success) return { ok: false, message: "Unknown rule." };
  const m = await withRequestUser(async (tx, user) => {
    const r = await forgetMemory(tx, p.data);
    if (r) await auditAs(tx, { userId: user.id, actor: "user" }, "memory.forget", p.data, r.scope);
    return r;
  });
  revalidatePath("/settings", "layout");
  return m ? { ok: true, message: "Forgotten." } : { ok: false, message: "That rule is not kept any more." };
}

/** Deletes every rule of the caller. */
export async function forgetAllRules(): Promise<MemoryResult> {
  const n = await withRequestUser(async (tx, user) => {
    const count = await forgetAllMemories(tx);
    await auditAs(tx, { userId: user.id, actor: "user" }, "memory.forget", undefined, `all · ${count}`);
    return count;
  });
  revalidatePath("/settings", "layout");
  return { ok: true, message: n ? `Forgot ${n} rule${n === 1 ? "" : "s"}.` : "Nothing to forget." };
}
