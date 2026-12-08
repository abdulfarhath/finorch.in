"use server";
/** D-free: the free-mode switch (users.settings.freeMode). One zod-checked boolean, one audit row, same transaction. */
import { eq, users } from "@orchesh/db";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export async function saveFreeMode(input: unknown): Promise<{ ok: boolean }> {
  const parsed = z.boolean().safeParse(input);
  if (!parsed.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row) return { ok: false };
    await tx.update(users).set({ settings: { ...row.settings, freeMode: parsed.data } }).where(eq(users.id, user.id));
    await auditAs(tx, { userId: user.id, actor: "user" }, "settings.free_mode", user.id, parsed.data ? "on" : "off");
    revalidate("/settings", "layout");
    return { ok: true };
  });
}
