"use server";
/**
 * Settings mutations. Every input is zod-validated here (server actions are public endpoints) and every
 * mutation writes an audit row in the same transaction. The raw API key never leaves this file:
 * not returned, not logged, not audited.
 */
import { revalidatePath } from "next/cache";
import { and, apiKeys, eq, extensionPairCodes, extensionSessions, isNull, users, uuidv7 } from "@orchesh/db";
import { sealApiKey, testApiKey, testStoredKey } from "@orchesh/ai-proxy";
import { auditAs } from "@/lib/audit";
import { deviceRevoked, newPairCode, PAIR_CODE_TTL_MS, sha256Hex } from "@/lib/device";
import { withRequestUser } from "@/lib/session";
import { fieldErrors } from "@/components/ui/field";
import { type ActionResult, zApiKeyForm, zLimitsForm, zRowId } from "@/lib/settings";

const who = (userId: string) => ({ userId, actor: "user" });

/** true = Anthropic accepted the key, false = rejected, null = Anthropic could not be reached. */
async function tryKey(key: string): Promise<boolean | null> {
  try {
    return await testApiKey(key);
  } catch {
    return null; // no logging: the error object is not inspected so nothing key-related can leak
  }
}

/** Add: test first, save only if the test passes (docs/11 §9). One key per user; remove to replace. */
export async function addApiKey(input: unknown): Promise<ActionResult> {
  const parsed = zApiKeyForm.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  const { label, apiKey } = parsed.data;
  const tested = await tryKey(apiKey);
  if (tested === null) return { ok: false, error: "Could not reach Anthropic to test the key. It was not saved. Try again." };
  if (!tested) return { ok: false, error: "Anthropic did not accept this key. It was not saved.", fields: { apiKey: "Key not accepted." } };
  return withRequestUser(async (tx, user) => {
    const [existing] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.userId, user.id)).limit(1);
    if (existing) return { ok: false, error: "You already have a key. Remove it first to add a new one." } as const;
    const id = uuidv7();
    const sealed = await sealApiKey(id, apiKey);
    await tx.insert(apiKeys).values({ id, userId: user.id, label, ...sealed, status: "active", lastTestedAt: new Date() });
    await auditAs(tx, who(user.id), "api_key.add", id);
    revalidatePath("/settings");
    return { ok: true } as const;
  });
}

/** Re-test the stored key. No tokens are used, so no ai_usage row (R14 covers model calls only). */
export async function testStoredApiKey(input: unknown): Promise<ActionResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, error: "Unknown key." };
  return withRequestUser(async (tx, user) => {
    const [row] = await tx.select().from(apiKeys).where(eq(apiKeys.id, id.data)).limit(1);
    if (!row) return { ok: false, error: "Unknown key." } as const;
    let tested: boolean | null;
    try {
      tested = await testStoredKey(row); // decrypts inside ai-proxy only (docs/11 §9)
    } catch {
      tested = null;
    }
    if (tested === null) return { ok: false, error: "Could not reach Anthropic. Try again." } as const;
    await tx
      .update(apiKeys)
      .set({ status: tested ? "active" : "invalid", lastTestedAt: new Date() })
      .where(eq(apiKeys.id, row.id));
    await auditAs(tx, who(user.id), "api_key.test", row.id, tested ? "ok" : "rejected");
    revalidatePath("/settings");
    return tested ? ({ ok: true } as const) : ({ ok: false, error: "Anthropic did not accept this key. Remove it and add a new one." } as const);
  });
}

/** Remove: delete the row at once (docs/11 §9). The UI reminds the user to revoke it in the Anthropic console. */
export async function removeApiKey(input: unknown): Promise<ActionResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, error: "Unknown key." };
  return withRequestUser(async (tx, user) => {
    const gone = await tx.delete(apiKeys).where(eq(apiKeys.id, id.data)).returning({ id: apiKeys.id });
    if (!gone.length) return { ok: false, error: "Unknown key." } as const;
    await auditAs(tx, who(user.id), "api_key.remove", id.data);
    revalidatePath("/settings");
    return { ok: true } as const;
  });
}

export async function saveLimits(input: unknown): Promise<ActionResult> {
  const parsed = zLimitsForm.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Check the fields below.", fields: fieldErrors(parsed.error.issues) };
  return withRequestUser(async (tx, user) => {
    const [row] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    if (!row) return { ok: false, error: "Account not found." } as const;
    await tx.update(users).set({ settings: { ...row.settings, ...parsed.data } }).where(eq(users.id, user.id));
    const { monthlyTokenLimit, alertPct } = parsed.data;
    await auditAs(tx, who(user.id), "settings.limits", user.id, `limit ${monthlyTokenLimit} · alert ${alertPct}%`);
    revalidatePath("/settings");
    return { ok: true } as const;
  });
}

/** Revoke: later HTTP calls get 401; the WS gateway (B4.2) closes open sockets with 4003 via onDeviceRevoked. */
export async function revokeDevice(input: unknown): Promise<ActionResult> {
  const id = zRowId.safeParse(input);
  if (!id.success) return { ok: false, error: "Unknown device." };
  const res = await withRequestUser(async (tx, user) => {
    const done = await tx
      .update(extensionSessions)
      .set({ status: "revoked" })
      .where(and(eq(extensionSessions.id, id.data), eq(extensionSessions.status, "active")))
      .returning({ id: extensionSessions.id });
    if (!done.length) return { ok: false, error: "This device is not active." } as const;
    await auditAs(tx, who(user.id), "device.revoke", id.data);
    return { ok: true } as const;
  });
  if (res.ok) {
    deviceRevoked(id.data); // after commit
    revalidatePath("/settings");
  }
  return res;
}

/** New one-time pairing code. Unused older codes of this user are deleted, so only one code is live. */
export async function createPairCode(): Promise<{ code: string; expiresAt: string }> {
  return withRequestUser(async (tx, user) => {
    await tx.delete(extensionPairCodes).where(and(eq(extensionPairCodes.userId, user.id), isNull(extensionPairCodes.usedAt)));
    const code = newPairCode();
    const expiresAt = new Date(Date.now() + PAIR_CODE_TTL_MS);
    const [row] = await tx
      .insert(extensionPairCodes)
      .values({ userId: user.id, codeHash: sha256Hex(code), expiresAt })
      .returning({ id: extensionPairCodes.id });
    await auditAs(tx, who(user.id), "device.pair_code", row?.id);
    return { code, expiresAt: expiresAt.toISOString() };
  });
}
