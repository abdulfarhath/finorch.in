"use server";
/**
 * D-stop: Settings › Security › Saved logins. Server actions are public endpoints: every input is zod-checked here, rows are written
 * only through withRequestUser (RLS: the caller's own profile values). The password goes from the form into the vault and nowhere
 * else: never into the answer, a log or an audit detail (the audit row names the host).
 */
import { z } from "zod";
import { SAVED_LOGIN_TERMS as T } from "@orchesh/shared";
import { forgetSiteLogin, loginHostOf, saveSiteLogin } from "@/lib/saved-logins";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

const zIn = z.strictObject({ host: z.string().min(1).max(253), username: z.string().min(1).max(320), password: z.string().min(1).max(1024) });

export type SavedLoginAnswer = { ok: boolean; message: string };

export async function saveLogin(input: unknown): Promise<SavedLoginAnswer> {
  const p = zIn.safeParse(input);
  if (!p.success) return { ok: false, message: T.fillAll };
  if (!loginHostOf(p.data.host)) return { ok: false, message: T.badHost };
  const ok = await withRequestUser((tx, user) => saveSiteLogin(tx, user.id, p.data));
  revalidate("/settings/security", "page");
  return ok ? { ok: true, message: T.saved } : { ok: false, message: T.failed };
}

export async function forgetLogin(host: unknown): Promise<SavedLoginAnswer> {
  const h = z.string().min(1).max(253).safeParse(host);
  if (!h.success) return { ok: false, message: T.failed };
  const ok = await withRequestUser((tx, user) => forgetSiteLogin(tx, user.id, h.data));
  revalidate("/settings/security", "page");
  return ok ? { ok: true, message: T.forgotten } : { ok: false, message: T.failed };
}
