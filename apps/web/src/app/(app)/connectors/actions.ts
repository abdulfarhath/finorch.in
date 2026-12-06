"use server";
/**
 * D-156: "notify me" on a connector that does not work yet. The id comes from the browser, so it is checked against
 * the catalog (packages/shared/src/connectors.ts) before anything is written. One row per user and connector (RLS:
 * owner_only on user_id). Pressing it again takes the note away.
 */
import { revalidatePath } from "next/cache";
import { and, connectorInterest, eq, type Tx } from "@orchesh/db";
import { canNotify, connectorById, zConnectorId } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";

export type InterestResult = { on: boolean } | { error: "unknown" };

/** The toggle itself, on a transaction that is already the user's (RLS). Exported for the test. */
export async function toggleInterest(tx: Tx, userId: string, id: string): Promise<InterestResult> {
  const x = zConnectorId.safeParse(id).success ? connectorById(id) : undefined;
  if (!x || !canNotify(x)) return { error: "unknown" };
  const [had] = await tx.select({ id: connectorInterest.id }).from(connectorInterest)
    .where(and(eq(connectorInterest.userId, userId), eq(connectorInterest.connector, x.id))).limit(1);
  if (had) {
    await tx.delete(connectorInterest).where(eq(connectorInterest.id, had.id));
    return { on: false };
  }
  await tx.insert(connectorInterest).values({ userId, connector: x.id }).onConflictDoNothing();
  return { on: true };
}

export async function toggleConnectorInterest(id: unknown): Promise<InterestResult> {
  if (typeof id !== "string") return { error: "unknown" };
  const out = await withRequestUser(async (tx, user) => {
    const r = await toggleInterest(tx, user.id, id);
    if ("on" in r) await auditAs(tx, { userId: user.id, actor: "user" }, r.on ? "connector.notify" : "connector.notify_off", id, id);
    return r;
  });
  revalidatePath("/connectors");
  return out;
}
