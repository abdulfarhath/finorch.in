/** POST /api/extension/logout — unpair → revoked, idle → expired (CONTRACT.md). Best effort for the extension. */
import { z } from "zod";
import { and, audit, eq, extensionSessions, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { deviceRevoked, jsonNoStore, requireDevice } from "@/lib/device";

const zLogout = z.strictObject({ reason: z.enum(["unpair", "idle"]) });

export async function POST(req: Request) {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const body = zLogout.safeParse(await req.json().catch(() => null));
  if (!body.success) return jsonNoStore({ error: "bad_request" }, 400);
  const status = body.data.reason === "unpair" ? "revoked" : "expired";
  await withUser(appDb(), device.userId, async (tx) => {
    await tx
      .update(extensionSessions)
      .set({ status })
      .where(and(eq(extensionSessions.id, device.id), eq(extensionSessions.status, "active")));
    await audit(tx, { userId: device.userId, actor: "extension", action: `device.${status}`, target: device.id });
  });
  deviceRevoked(device.id); // after commit: the gateway closes this device's sockets
  return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
}
