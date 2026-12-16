"use server";
/** D-cloudrun6: Settings › Tasks. Zod-checked input; the merge and the audit row are lib/browser/task-settings.ts. */
import { z } from "zod";
import { setDefaultWhere, setKeepSignedIn } from "@/lib/browser/task-settings";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

export async function saveDefaultWhere(input: unknown): Promise<{ ok: boolean }> {
  const p = z.enum(["ask", "local", "server"]).safeParse(input);
  if (!p.success) return { ok: false };
  const ok = await withRequestUser((tx, user) => setDefaultWhere(tx, user.id, p.data));
  if (ok) revalidate("/settings/tasks", "page");
  return { ok };
}

export async function saveKeepSignedIn(input: unknown): Promise<{ ok: boolean; site?: string; error?: string }> {
  const p = z.strictObject({ site: z.string().min(1).max(300), on: z.boolean() }).safeParse(input);
  if (!p.success) return { ok: false, error: "bad_site" };
  const r = await withRequestUser(async (tx, user) => ({ ...(await setKeepSignedIn(tx, user.id, p.data.site, p.data.on)), userId: user.id }));
  if (r.ok && !p.data.on && r.site) {
    // Off: what was kept for the site is forgotten now (the list no longer names it, so it would never be read again anyway).
    const { stateStore } = await import("@/lib/browser/live");
    await stateStore()?.forget(r.userId, r.site).catch(() => undefined);
  }
  if (r.ok) revalidate("/settings/tasks", "page");
  return { ok: r.ok, ...(r.site ? { site: r.site } : {}), ...(r.error ? { error: r.error } : {}) };
}
