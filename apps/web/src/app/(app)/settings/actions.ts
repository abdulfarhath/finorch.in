"use server";
/**
 * Pairing code action. The API key and limit actions moved to keys-actions.ts (FX8.4).
 */
import { and, eq, extensionPairCodes, isNull } from "@orchesh/db";
import { auditAs } from "@/lib/audit";
import { newPairCode, PAIR_CODE_TTL_MS, sha256Hex } from "@/lib/device";
import { withRequestUser } from "@/lib/session";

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
