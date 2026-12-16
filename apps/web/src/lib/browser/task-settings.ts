/**
 * D-cloudrun6: Settings › Tasks. "Where tasks run" (users.settings.defaultWhere: ask, the default; local = My Chrome; server = the
 * FINORCH live browser) and the per-site "Stay signed in on the live browser" list (users.settings.keepSignedIn, default empty).
 * Each save is ONE atomic jsonb merge (the other settings are kept) and one audit row (no site in the audit: it is the user's).
 */
import { eq, sql, type Tx, users } from "@orchesh/db";
import { auditAs } from "../audit";
import { KEEP_SITES_MAX, siteOf } from "./storage-state";

export type DefaultWhere = "ask" | "local" | "server";
export const isDefaultWhere = (v: unknown): v is DefaultWhere => v === "ask" || v === "local" || v === "server";

export interface TaskSettings { defaultWhere: DefaultWhere; keepSignedIn: string[]; /** False until the user saved a choice (the old browser key may move in once). */ chosen: boolean }

export async function taskSettingsOf(tx: Tx, userId: string): Promise<TaskSettings> {
  const [u] = await tx.select({ s: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const s = u?.s ?? {};
  const keep = Array.isArray(s.keepSignedIn) ? s.keepSignedIn.filter((x): x is string => typeof x === "string" && siteOf(x) === x) : [];
  return { defaultWhere: isDefaultWhere(s.defaultWhere) ? s.defaultWhere : "ask", keepSignedIn: keep.slice(0, KEEP_SITES_MAX), chosen: isDefaultWhere(s.defaultWhere) };
}

const merge = (tx: Tx, userId: string, part: Record<string, unknown>) =>
  tx.update(users).set({ settings: sql`coalesce(${users.settings}, '{}'::jsonb) || ${JSON.stringify(part)}::jsonb` }).where(eq(users.id, userId)).returning({ id: users.id });

export async function setDefaultWhere(tx: Tx, userId: string, where: DefaultWhere): Promise<boolean> {
  if (!isDefaultWhere(where)) return false;
  if ((await merge(tx, userId, { defaultWhere: where })).length === 0) return false;
  await auditAs(tx, { userId, actor: "user" }, "settings.default_where", userId, where);
  return true;
}

/** Turn "stay signed in" on or off for one site. Off also forgets what was kept for it (`forget`, after the commit is fine). */
export async function setKeepSignedIn(tx: Tx, userId: string, raw: string, on: boolean): Promise<{ ok: boolean; site?: string; error?: "bad_site" | "too_many" }> {
  const site = siteOf(raw);
  if (!site) return { ok: false, error: "bad_site" };
  const now = (await taskSettingsOf(tx, userId)).keepSignedIn;
  const next = on ? [...new Set([...now, site])] : now.filter((s) => s !== site);
  if (next.length > KEEP_SITES_MAX) return { ok: false, error: "too_many" };
  if ((await merge(tx, userId, { keepSignedIn: next })).length === 0) return { ok: false };
  await auditAs(tx, { userId, actor: "user" }, "settings.keep_signed_in", userId, on ? "on" : "off");
  return { ok: true, site };
}
