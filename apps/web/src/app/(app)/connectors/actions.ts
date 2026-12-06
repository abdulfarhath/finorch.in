"use server";
/**
 * D-156: "notify me" on a connector that does not work yet. The id comes from the browser, so it is checked against
 * the catalog (packages/shared/src/connectors.ts) before anything is written. One row per user and connector (RLS:
 * owner_only on user_id, store: packages/db/src/connector-interest.ts). Pressing it again takes the note away.
 */
import { revalidatePath } from "next/cache";
import { toggleConnectorInterest as toggle } from "@orchesh/db";
import { notifiable, zProviderId } from "@orchesh/shared";
import "@/lib/connections";
import { dbStore, disconnectIn } from "@/lib/connections/tokens";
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

export type DisconnectResult = { ok: true } | { error: "unknown" };

/**
 * C1 (D-conn1): disconnect an app: revoke the token when the app has a revoke URL, then delete the link (RLS: only
 * the caller's row). The id comes from the browser: checked by shape first.
 */
export async function disconnect(provider: unknown): Promise<DisconnectResult> {
  const id = zProviderId.safeParse(provider);
  if (!id.success) return { error: "unknown" };
  const gone = await withRequestUser(async (tx, user) => {
    const had = await disconnectIn(dbStore(tx), id.data);
    if (had) await auditAs(tx, { userId: user.id, actor: "user" }, "connector.disconnect", id.data);
    return had;
  });
  revalidatePath("/connectors");
  return gone ? { ok: true } : { error: "unknown" };
}
