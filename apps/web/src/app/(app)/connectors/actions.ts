"use server";
/**
 * D-156: "notify me" on a connector that does not work yet. The id comes from the browser, so it is checked against
 * the catalog (packages/shared/src/connectors.ts) before anything is written. One row per user and connector (RLS:
 * owner_only on user_id, store: packages/db/src/connector-interest.ts). Pressing it again takes the note away.
 */
import { revalidatePath } from "next/cache";
import { toggleConnectorInterest as toggle } from "@orchesh/db";
import { notifiable } from "@orchesh/shared";
import { auditAs } from "@/lib/audit";
import { withRequestUser } from "@/lib/session";

export type InterestResult = { on: boolean } | { error: "unknown" };

export async function toggleConnectorInterest(id: unknown): Promise<InterestResult> {
  const x = notifiable(id);
  if (!x) return { error: "unknown" };
  const on = await withRequestUser(async (tx, user) => {
    const now = await toggle(tx, user.id, x.id);
    await auditAs(tx, { userId: user.id, actor: "user" }, now ? "connector.notify" : "connector.notify_off", x.id);
    return now;
  });
  revalidatePath("/connectors");
  return { on };
}
