"use server";
/**
 * Settings: API keys per AI provider (D-provider1), the active provider and the monthly limit (FX8.4, F-14).
 * Every input is zod-validated here (server actions are public endpoints) and every mutation writes an audit row in the same transaction. The raw API key never leaves
 * this file: not returned, not logged, not audited. Storage is the existing vault path (sealApiKey / openApiKey).
 *
 * Roles live in api_keys.status: `active` = the main key of its provider, `spare` = the Anthropic fallback, `invalid` =
 * a main key that failed its test. packages/ai-proxy/src/call.ts uses the active provider's main key, and for
 * Anthropic the spare when the main key fails with an auth / credit error.
 */
import { and, apiKeys, eq, users, uuidv7, type Tx } from "@orchesh/db";
import { sealApiKey, testApiKey, testStoredKey } from "@orchesh/ai-proxy";
import { AI_PROVIDER_LABEL, SETTINGS_TERMS as T, type AiProvider } from "@orchesh/shared";
import { activeAfter, planAdd, spareToPromote } from "@/lib/ai-provider-keys";
import { auditAs } from "@/lib/audit";
import { announceResumed, resumeFixed, type Resumed } from "@/lib/engine/setup-fixed";
import { limitFixes } from "@/lib/engine/wait-kind";
import { monthSummary } from "@/lib/usage";
import { revalidate } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";
import { fieldErrors } from "@/components/ui/field";
import { zActiveProvider, zApiKeyForm, zLimitsForm, zRowId } from "@/lib/settings";

export type KeyResult = { ok: boolean; message: string; fields?: Record<string, string> };

const who = (userId: string) => ({ userId, actor: "user" });
const name = (p: AiProvider) => AI_PROVIDER_LABEL[p];

/** true = the provider accepted the key, false = rejected, null = no clear answer (could not reach it, no model list). */
async function tryKey(key: string, provider: AiProvider, baseUrl: string | null): Promise<boolean | null> {
  try {
    return await testApiKey(key, provider, baseUrl);
  } catch {
    return null; // the error object is not inspected, so nothing key-related can leak
  }
}

/** D-provider1: keep users.settings.aiProvider on a provider with a usable key (activeAfter). Returns the new value. */
async function settleActive(tx: Tx, userId: string): Promise<AiProvider | undefined> {
  const rows = await tx.select({ id: apiKeys.id, provider: apiKeys.provider, status: apiKeys.status }).from(apiKeys).where(eq(apiKeys.userId, userId));
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return undefined;
  const next = activeAfter(u.settings.aiProvider, rows);
  if (next !== u.settings.aiProvider) {
    const { aiProvider: _old, ...rest } = u.settings;
    await tx.update(users).set({ settings: next ? { ...rest, aiProvider: next } : rest }).where(eq(users.id, userId));
    await auditAs(tx, who(userId), "settings.ai_provider", userId, next ?? "anthropic");
  }
  return next;
}

/**
 * Add: test first, save only if the test passes. Anthropic: the first key is the main key, the second the spare.
 * Another provider: one key; a new one replaces the old (same row, new envelope). The key, base URL and model ids are
 * zod-checked here (server actions are public endpoints).
 */
export async function addApiKey(input: unknown): Promise<KeyResult> {
  const parsed = zApiKeyForm.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  const { provider, label, apiKey, baseUrl, modelSmall, modelLarge } = parsed.data;
  const tested = await tryKey(apiKey, provider, baseUrl);
  if (tested === null) return { ok: false, message: T.addUnreachable(name(provider)) };
  if (!tested) return { ok: false, message: T.addRejected(name(provider)), fields: { apiKey: T.testRejected(name(provider)) } };
  let resumed: Resumed[] = [];
  const res = await withRequestUser(async (tx, user) => {
    const rows = await tx.select({ id: apiKeys.id, provider: apiKeys.provider, status: apiKeys.status }).from(apiKeys).where(eq(apiKeys.userId, user.id));
    const plan = planAdd(rows, provider);
    if (plan.kind === "full") return { ok: false, message: T.tooMany };
    const extra = { baseUrl, modelSmall, modelLarge };
    let message: string;
    if (plan.kind === "replace") {
      const sealed = await sealApiKey(plan.id, apiKey); // aad = the same row id
      await tx.update(apiKeys).set({ label, ...sealed, ...extra, status: "active", lastTestedAt: new Date() }).where(eq(apiKeys.id, plan.id));
      await auditAs(tx, who(user.id), "api_key.replace", plan.id, provider);
      message = T.keyReplaced(name(provider));
    } else {
      const id = uuidv7();
      const sealed = await sealApiKey(id, apiKey);
      await tx.insert(apiKeys).values({ id, userId: user.id, provider, label, ...sealed, ...extra, status: plan.status, lastTestedAt: new Date() });
      await auditAs(tx, who(user.id), "api_key.add", id, provider === "anthropic" ? plan.role : provider);
      message = provider === "anthropic" ? T.keyAdded(plan.role) : T.keySaved(name(provider));
    }
    await settleActive(tx, user.id); // the first usable key becomes the active provider
    resumed = await resumeFixed(tx, user.id, "key"); // D-core2-5g: runs that waited for a key go on
    revalidate("/settings", "layout");
    return { ok: true, message };
  });
  announceResumed(resumed);
  return res;
}

/** Test one stored key with one minimal request (no tokens, so no ai_usage row). Plain-words result. */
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
    if (tested === null) return { ok: false, message: T.testUnreachable(name(row.provider)) };
    const spare = row.status === "spare";
    // A spare keeps its role; a main key moves between active and invalid.
    await tx
      .update(apiKeys)
      .set({ ...(spare ? {} : { status: tested ? "active" : "invalid" }), lastTestedAt: new Date() })
      .where(eq(apiKeys.id, row.id));
    await auditAs(tx, who(user.id), "api_key.test", row.id, tested ? "ok" : "rejected");
    await settleActive(tx, user.id);
    if (tested) resumed = await resumeFixed(tx, user.id, "key"); // D-core2-5g: the key is valid now
    revalidate("/settings", "layout");
    return tested ? { ok: true, message: T.testOk(name(row.provider)) } : { ok: false, message: spare ? T.testSpareRejected : T.testRejected(name(row.provider)) };
  });
  announceResumed(resumed);
  return res;
}

/** Remove: delete the row at once. Removing the main Anthropic key promotes its spare to main. */
export async function removeApiKey(input: unknown): Promise<KeyResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, message: T.unknownKey };
  return withRequestUser(async (tx, user) => {
    const gone = await tx.delete(apiKeys).where(eq(apiKeys.id, id.data)).returning({ status: apiKeys.status, provider: apiKeys.provider });
    if (!gone.length) return { ok: false, message: T.unknownKey };
    const rows = await tx.select({ id: apiKeys.id, provider: apiKeys.provider, status: apiKeys.status }).from(apiKeys).where(eq(apiKeys.userId, user.id));
    const promote = spareToPromote(rows, gone[0]!);
    if (promote) await tx.update(apiKeys).set({ status: "active" }).where(and(eq(apiKeys.id, promote), eq(apiKeys.provider, "anthropic")));
    await auditAs(tx, who(user.id), "api_key.remove", id.data);
    await settleActive(tx, user.id);
    revalidate("/settings", "layout");
    return { ok: true, message: `${T.keyRemoved} ${T.removeNote(name(gone[0]!.provider))}` };
  });
}

/** D-provider1: choose the provider every AI call uses. Only one with a key that passed its test. */
export async function setActiveProvider(input: unknown): Promise<KeyResult> {
  const p = zActiveProvider.safeParse(input);
  if (!p.success) return { ok: false, message: T.unknownKey };
  let resumed: Resumed[] = [];
  const res = await withRequestUser(async (tx, user) => {
    const [key] = await tx.select({ id: apiKeys.id }).from(apiKeys)
      .where(and(eq(apiKeys.userId, user.id), eq(apiKeys.provider, p.data), eq(apiKeys.status, "active"))).limit(1);
    if (!key) return { ok: false, message: T.activeNoKey(name(p.data)) };
    const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!u) return { ok: false, message: "Account not found." };
    await tx.update(users).set({ settings: { ...u.settings, aiProvider: p.data } }).where(eq(users.id, user.id));
    await auditAs(tx, who(user.id), "settings.ai_provider", user.id, p.data);
    resumed = await resumeFixed(tx, user.id, "key");
    revalidate("/settings", "layout");
    return { ok: true, message: T.activeSaved(name(p.data)) };
  });
  announceResumed(resumed);
  return res;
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
