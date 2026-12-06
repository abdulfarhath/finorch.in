/**
 * D-core2-2d: POST /api/extension/runs/:runId/{pause,stop} (the side panel over HTTP, Bearer device token) as
 * controller events of the run's chat, as the device's user (RLS: only that user's runs). A run that is not its
 * chat's current run keeps deviceRunControl (it moves only that run).
 */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { runs } from "@orchesh/db";
import { runControlEvent } from "@/app/(app)/chat/actions";
import { jsonNoStore, requireDevice } from "@/lib/device";
import { deviceRunControl } from "@/lib/runs";
import { asDeviceUser, withRequestUser } from "@/lib/session";

type Ctx = { params: Promise<{ runId: string }> };

export const controlledDeviceControl = (action: "pause" | "stop") => async (req: Request, ctx: Ctx) => {
  const device = await requireDevice(req);
  if (device instanceof Response) return device;
  const id = z.uuid().safeParse((await ctx.params).runId);
  if (!id.success) return jsonNoStore({ error: "not_found" }, 404);
  const out = await asDeviceUser(device.userId, async () => {
    // D-rev24 (4): an optional client id of the press (header x-press-id): a double press with it runs once (200).
    const press = req.headers.get("x-press-id");
    const c = await runControlEvent({ runId: id.data, intent: action, ...(press && /^[A-Za-z0-9-]{8,64}$/.test(press) ? { pressId: press } : {}) });
    if (c.notCurrent) return null;
    if (c.error) return jsonNoStore({ error: c.error }, 409);
    const [r] = await withRequestUser((tx) => tx.select({ status: runs.status }).from(runs).where(eq(runs.id, id.data)).limit(1));
    return jsonNoStore({ status: r?.status ?? null });
  });
  return out ?? deviceRunControl(action)(req, ctx);
};
