"use server";
/** D-free: the free-mode switch (users.settings.freeMode). One zod-checked boolean, one audit row, same transaction. */
import { eq, sql, users } from "@orchesh/db";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export async function saveFreeMode(input: unknown): Promise<{ ok: boolean }> {
  const parsed = z.boolean().safeParse(input);
  if (!parsed.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    // One atomic jsonb merge in SQL (no read-modify-write: a parallel settings save is never overwritten).
    const done = await tx.update(users).set({ settings: sql`coalesce(${users.settings}, '{}'::jsonb) || ${JSON.stringify({ freeMode: parsed.data })}::jsonb` })
      .where(eq(users.id, user.id)).returning({ id: users.id });
    if (done.length === 0) return { ok: false };
    await auditAs(tx, { userId: user.id, actor: "user" }, "settings.free_mode", user.id, parsed.data ? "on" : "off");
    revalidate("/settings", "layout");
    return { ok: true };
  });
}
