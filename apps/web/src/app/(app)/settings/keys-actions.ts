"use server";
/**
 * Settings: API keys and the monthly limit (FX8.4, F-14). Every input is zod-validated here (server actions are
 * public endpoints) and every mutation writes an audit row in the same transaction. The raw API key never leaves
 * this file: not returned, not logged, not audited. Storage is the existing vault path (sealApiKey / openApiKey).
 *
 * Roles live in api_keys.status: `active` = the main key, `spare` = the fallback, `invalid` = a main key that failed
 * its test. packages/ai-proxy/src/call.ts uses the spare when the main key fails with an auth / credit error.
 */
import { apiKeys, eq, users, uuidv7 } from "@orchesh/db";
import { sealApiKey, testApiKey, testStoredKey } from "@orchesh/ai-proxy";
import { SETTINGS_TERMS as T } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { announceResumed, resumeFixed, type Resumed } from "@/lib/engine/setup-fixed";
import { limitFixes } from "@/lib/engine/wait-kind";
import { monthSummary } from "@/lib/usage";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";
import { fieldErrors } from "@/components/ui/field";
import { zApiKeyForm, zLimitsForm, zRowId } from "@/lib/settings";

export type KeyResult = { ok: boolean; message: string; fields?: Record<string, string> };

const who = (userId: string) => ({ userId, actor: "user" });
const MAX_KEYS = 2; // one main, one spare

/** true = Anthropic accepted the key, false = rejected, null = Anthropic could not be reached. */
async function tryKey(key: string): Promise<boolean | null> {
  try {
    return await testApiKey(key);
  } catch {
    return null; // the error object is not inspected, so nothing key-related can leak
  }
}

/** Add: test first, save only if the test passes. The first key is the main key, the second the spare. */
export async function addApiKey(input: unknown): Promise<KeyResult> {
  const parsed = zApiKeyForm.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  const { label, apiKey } = parsed.data;
  const tested = await tryKey(apiKey);
  if (tested === null) return { ok: false, message: T.addUnreachable };
  if (!tested) return { ok: false, message: T.addRejected, fields: { apiKey: T.testRejected } };
  let resumed: Resumed[] = [];
  const res = await withRequestUser(async (tx, user) => {
    const existing = await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.userId, user.id));
    if (existing.length >= MAX_KEYS) return { ok: false, message: T.tooMany };
    const role = existing.length === 0 ? "main" : "spare";
    const id = uuidv7();
    const sealed = await sealApiKey(id, apiKey);
    await tx.insert(apiKeys).values({
      id, userId: user.id, label, ...sealed, status: role === "main" ? "active" : "spare", lastTestedAt: new Date(),
    });
    await auditAs(tx, who(user.id), "api_key.add", id, role);
    resumed = await resumeFixed(tx, user.id, "key"); // D-core2-5g: runs that waited for a key go on
    revalidate("/settings", "layout");
    return { ok: true, message: T.keyAdded(role) };
  });
  announceResumed(resumed);
  return res;
}

/** Test one stored key with one minimal request (a model list: no tokens, so no ai_usage row). Plain-words result. */
export async function testApiKeyById(input: unknown): Promise<KeyResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, message: T.unknownKey };
  let resumed: Resumed[] = [];
  const res = await withRequestUser(async (tx, user) => {
    const [row] = await tx.select().from(apiKeys).where(eq(apiKeys.id, id.data)).limit(1);
    if (!row) return { ok: false, message: T.unknownKey };
    let tested: boolean | null;
    try {
      tested = await testStoredKey(row); // decrypts inside ai-proxy only
    } catch {
      tested = null;
    }
    if (tested === null) return { ok: false, message: T.testUnreachable };
    const spare = row.status === "spare";
    // A spare keeps its role; a main key moves between active and invalid.
    await tx
      .update(apiKeys)
      .set({ ...(spare ? {} : { status: tested ? "active" : "invalid" }), lastTestedAt: new Date() })
      .where(eq(apiKeys.id, row.id));
    await auditAs(tx, who(user.id), "api_key.test", row.id, tested ? "ok" : "rejected");
    if (tested) resumed = await resumeFixed(tx, user.id, "key"); // D-core2-5g: the key is valid now
    revalidate("/settings", "layout");
    return tested ? { ok: true, message: T.testOk } : { ok: false, message: spare ? T.testSpareRejected : T.testRejected };
  });
  announceResumed(resumed);
  return res;
}

/** Remove: delete the row at once. Removing the main key promotes the spare to main. */
export async function removeApiKey(input: unknown): Promise<KeyResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, message: T.unknownKey };
  return withRequestUser(async (tx, user) => {
    const gone = await tx.delete(apiKeys).where(eq(apiKeys.id, id.data)).returning({ status: apiKeys.status });
    if (!gone.length) return { ok: false, message: T.unknownKey };
    if (gone[0]!.status !== "spare") {
      const [spare] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.status, "spare")).limit(1);
      if (spare) await tx.update(apiKeys).set({ status: "active" }).where(eq(apiKeys.id, spare.id));
    }
    await auditAs(tx, who(user.id), "api_key.remove", id.data);
    revalidate("/settings", "layout");
    return { ok: true, message: `${T.keyRemoved} ${T.removeNote}` };
  });
}

/** The one monthly token limit and the warning percent (users.settings). */
export async function saveLimit(input: unknown): Promise<KeyResult> {
  const parsed = zLimitsForm.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  let resumed: Resumed[] = [];
  const res = await withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row) return { ok: false, message: "Account not found." };
    await tx.update(users).set({ settings: { ...row.settings, ...parsed.data } }).where(eq(users.id, user.id));
    const { monthlyTokenLimit, alertPct } = parsed.data;
    await auditAs(tx, who(user.id), "settings.limits", user.id, `limit ${monthlyTokenLimit} · warn ${alertPct}%`);
    // D-core2-5g / D-rev23: the runs that waited for the limit go on only when it is above this month's use.
    const used = (await monthSummary(tx, user.id)).counted;
    const fixes = limitFixes(monthlyTokenLimit, used);
    if (fixes) resumed = await resumeFixed(tx, user.id, "limit");
    revalidate("/settings", "layout");
    revalidate("/settings/usage");
    return { ok: true, message: fixes ? T.limitSaved : T.limitBelowUsed(used) };
  });
  announceResumed(resumed);
  return res;
}
