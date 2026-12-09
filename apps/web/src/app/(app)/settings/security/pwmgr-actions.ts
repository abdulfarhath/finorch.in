"use server";
/**
 * Feature #12: Settings › Security › Password managers. Connect / test / disconnect a manager and choose which source
 * fills a login first. Every input is zod-checked here (trust boundary); the token goes from the form to the adapter's
 * test call and then into the sealed row, never into a log, an audit detail or the answer (R2).
 */
import { setLoginSource } from "@orchesh/db";
import { z } from "zod";
import { auditAs } from "@/lib/audit";
import { connectSource, disconnectSource, pmRateOk, testSource } from "@/lib/pwmgr/source";
import { PM_PROVIDERS, type PmWhy } from "@/lib/pwmgr/types";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";

const zProvider = z.enum(PM_PROVIDERS);
const zFields = z.record(z.string().max(40), z.string().max(4096)).refine((o) => Object.keys(o).length <= 10);

type Answer = { ok: true; label?: string } | { ok: false; why: PmWhy };

export async function connectPasswordManager(provider: unknown, fields: unknown): Promise<Answer> {
  const p = zProvider.safeParse(provider);
  const f = zFields.safeParse(fields);
  if (!p.success || !f.success) return { ok: false, why: "bad_input" };
  if (!(await withRequestUser((_tx, user) => Promise.resolve(pmRateOk(user.id))))) return { ok: false, why: "unreachable" }; // each try reaches an outside server
  const r = await connectSource((fn) => withRequestUser((tx) => fn(tx)), p.data, f.data);
  if (r.ok) {
    await withRequestUser((tx, user) => auditAs(tx, { userId: user.id, actor: "user" }, "settings.pm_connect", user.id, p.data));
    revalidate("/settings/security", "page");
  }
  return r;
}

export async function testPasswordManager(provider: unknown): Promise<Answer> {
  const p = zProvider.safeParse(provider);
  if (!p.success) return { ok: false, why: "bad_input" };
  if (!(await withRequestUser((_tx, user) => Promise.resolve(pmRateOk(user.id))))) return { ok: false, why: "unreachable" };
  const r = await testSource((fn) => withRequestUser((tx) => fn(tx)), p.data);
  revalidate("/settings/security", "page");
  return r;
}

export async function disconnectPasswordManager(provider: unknown): Promise<{ ok: boolean }> {
  const p = zProvider.safeParse(provider);
  if (!p.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    const gone = await disconnectSource(tx, p.data);
    if (gone) await auditAs(tx, { userId: user.id, actor: "user" }, "settings.pm_disconnect", user.id, p.data);
    revalidate("/settings/security", "page");
    return { ok: gone };
  });
}

export async function saveLoginSource(input: unknown): Promise<{ ok: boolean }> {
  const v = z.enum(["vault", "password_manager"]).safeParse(input);
  if (!v.success) return { ok: false };
  return withRequestUser(async (tx, user) => {
    await setLoginSource(tx, user.id, v.data);
    await auditAs(tx, { userId: user.id, actor: "user" }, "settings.login_source", user.id, v.data);
    revalidate("/settings/security", "page");
    return { ok: true };
  });
}
