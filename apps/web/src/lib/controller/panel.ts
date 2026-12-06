/**
 * D-core2-2d: the side panel's presses go through the one controller. Registered at boot (server.ts, the bench world)
 * like the run loops: the gateway hands each panel press (continue / control / approve frame) here with the
 * socket's user (checked by the run token at connect), and the chat's controller path runs as that user (RLS).
 */
import { panelControlEvent } from "@/app/(app)/chat/actions";
import { asDeviceUser } from "../session";
import { setPanelHandler } from "../ws/gateway";

setPanelHandler(async (userId, runId, eventId, act) => {
  const r = await asDeviceUser(userId, () => panelControlEvent({ runId, id: eventId, act }));
  return r.toLoop ? "pass" : "done";
});
