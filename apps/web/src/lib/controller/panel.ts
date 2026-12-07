/**
 * D-core2-2d: the side panel's presses go through the one controller. Registered at boot (server.ts, the bench world)
 * like the run loops: the gateway hands each panel press (continue / control / approve frame) here with the
 * socket's user (checked by the run token at connect), and the chat's controller path runs as that user (RLS).
 * D-rev24 (5): this file, not chat/actions.ts ("use server": every export there is a client-callable action).
 */
import "@/app/(app)/chat/actions"; // registers the chat's controller path (chatEntry)
import { and, chatOfRun, chatTaskStateOf, eq, gateEvents, isNull } from "@orchesh/db";
import type { HandoverKind } from "@orchesh/shared";
import { z } from "zod";
import { approveCheck } from "../engine/approve";
import { asDeviceUser, withRequestUser } from "../session";
import { sendToRun, setPanelHandler } from "../ws/gateway";
import { chatEntry } from "./chat-entry";
import type { Handled, PanelFrame } from "./handle";

const zPanelEvent = z.strictObject({
  runId: z.uuid(),
  /** The frame's run id + seq (gateway): a resent frame is one event. */
  id: z.string().min(1).max(120),
  act: z.discriminatedUnion("t", [
    z.strictObject({ t: z.literal("continue") }),
    z.strictObject({ t: z.literal("control"), action: z.enum(["pause", "resume", "stop", "take_over"]) }),
    z.strictObject({ t: z.literal("approve"), gate_id: z.string().min(1).max(64) }),
  ]),
});

/**
 * D-core2-2d: a side panel press (the run socket's continue / control / approve frame) as a controller event of the
 * run's chat. The user is the request user: the device's user (`asDeviceUser`, below), so RLS sees only that user's
 * runs. D-rev24 (5): not a server action (no client can call it). `toLoop`: hand the frame to the run's loop (the
 * controller allowed it and the loop's handler is the effect; or the run is not its chat's current run, or the state
 * does not take it: the loop's own guards, as before). A panel [Yes] is never handed on: approve_click or nothing.
 */
export async function panelControlEvent(input: unknown): Promise<{ toLoop: boolean; error?: string }> {
  const p = zPanelEvent.safeParse(input);
  if (!p.success) return { toLoop: false, error: "Invalid action." };
  const { runId, id, act } = p.data;
  const at = await withRequestUser(async (tx) => {
    const chatId = await chatOfRun(tx, runId);
    return chatId ? { chatId, run: (await chatTaskStateOf(tx, chatId))?.runId ?? null } : null;
  });
  if (!at || at.run !== runId) return { toLoop: act.t !== "approve" };
  const frame: PanelFrame = act.t === "approve" ? { t: "approve", gateId: act.gate_id } : act.t === "continue" ? { t: "continue" } : { t: "control", action: act.action };
  const panel = { toLoop: false };
  let h: Handled | undefined;
  const r = await chatEntry().controlChat({ chatId: at.chatId }, () => ({ via: "panel", id, frame }), { panel, handled: (x) => { h = x; } });
  if (panel.toLoop) return { toLoop: true };
  // Not taken by this state (or no intent): the loop's own guards decide, as before the controller. A [Yes] is not.
  if (act.t !== "approve" && (!h?.action || h.action.kind === "not_allowed")) return { toLoop: true };
  // Refused (a SUBMIT wait with no send seen, a value still asked): the panel dropped its gate when it sent the
  // frame, so the open gate is announced again (an approve gate with its id: the panel's [Yes] again).
  if (act.t === "continue") {
    const g = await withRequestUser(async (tx) => {
      const [open] = await tx.select({ id: gateEvents.id, kind: gateEvents.kind }).from(gateEvents)
        .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))).limit(1);
      // An approve gate only when the code knows the control to click (the chat's "Click <label>?" card).
      return open ? { ...open, approve: (await approveCheck(tx, runId, open.id)).ok } : undefined;
    });
    if (g) sendToRun(runId, { t: "gate", gate: g.kind as HandoverKind, ...(g.approve ? { gate_id: g.id, approve: true as const } : {}) });
  }
  return { toLoop: false, ...(r.error ? { error: r.error } : {}) };
}

setPanelHandler(async (userId, runId, eventId, act) => {
  const r = await asDeviceUser(userId, () => panelControlEvent({ runId, id: eventId, act }));
  return r.toLoop ? "pass" : "done";
});
