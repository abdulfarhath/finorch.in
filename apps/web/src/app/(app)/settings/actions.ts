"use server";
/**
 * One-time pairing code for automatic pairing (never shown to the user). The API key and limit actions moved to keys-actions.ts (FX8.4).
 */
import { and, eq, extensionPairCodes, isNull } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { newPairCode, PAIR_CODE_TTL_MS, sha256Hex } from "@/lib/device";
import { requireUser, withRequestUser } from "@/lib/session";

const who = (userId: string) => ({ userId, actor: "user" });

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

// shortcut: per-user counter in server memory (per process, reset on restart) — upgrade: count `device.pair_code` audit rows of the last 10 min
const AUTO_WINDOW_MS = 10 * 60_000;
const AUTO_MAX = 5;
const g = globalThis as unknown as { orcheshAutoPair?: Map<string, { n: number; resetAt: number }> };
const autoTries = (g.orcheshAutoPair ??= new Map());

/**
 * D-96 automatic pairing: the app shell makes a code for the signed-in user and hands it to the extension over the
 * origin-locked externally_connectable channel (never shown, never typed). Same code rules as `createPairCode`
 * (single use, 10 min, replaces older unused codes), plus at most 5 automatic codes per user per 10 minutes.
 */
export async function autoPairCode(): Promise<{ code: string } | { error: string }> {
  const user = await requireUser();
  const now = Date.now();
  const t = autoTries.get(user.id);
  if (!t || t.resetAt < now) autoTries.set(user.id, { n: 1, resetAt: now + AUTO_WINDOW_MS });
  else if (++t.n > AUTO_MAX) return { error: "too many pairing tries in a few minutes; wait a few minutes" };
  const { code } = await createPairCode();
  return { code };
}
