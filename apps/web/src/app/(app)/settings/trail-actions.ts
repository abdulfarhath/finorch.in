"use server";
/** Lane rules #11: how long the trail of each run is kept (users.settings.trailRetentionDays; 0 = only while the run exists). */
import { eq, users } from "@orchesh/db";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

const zDays = z.union([z.literal(30), z.literal(90), z.literal(365), z.literal(0)]);

export async function saveTrailRetention(input: unknown): Promise<{ ok: boolean }> {
  const parsed = zDays.safeParse(input);
  if (!parsed.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row) return { ok: false };
    await tx.update(users).set({ settings: { ...row.settings, trailRetentionDays: parsed.data } }).where(eq(users.id, user.id));
    await auditAs(tx, { userId: user.id, actor: "user" }, "settings.trail_retention", user.id, String(parsed.data));
    revalidate("/settings", "layout");
    return { ok: true };
  });
}
