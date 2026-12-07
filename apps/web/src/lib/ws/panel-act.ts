/**
 * D-core2-2d / D-rev24: which client frames are the user's side panel presses (controller events), and their event
 * id. Pure (the gateway calls it), so it is tested without a socket.
 */
import type { ClientFrame, ControlAction } from "@orchesh/shared";

/** A side panel press: "i did it, continue", a control (not skip), or [Yes] at an approve gate. */
export type PanelAct = { t: "continue" } | { t: "control"; action: ControlAction } | { t: "approve"; gate_id: string };

/**
 * The user's press, or null: a data frame, an `auto` continue (the extension saw the gate done), the extension's own
 * continue after an approved click (`after_click`, D-rev24 2), and `skip`.
 */
export function panelAct(m: ClientFrame): PanelAct | null {
  if (m.t === "approve") return { t: "approve", gate_id: m.gate_id };
  if (m.t === "continue") return m.auto || m.after_click ? null : { t: "continue" };
  if (m.t === "control" && m.action !== "skip") return { t: "control", action: m.action };
  return null;
}

/**
 * D-rev24 (1): the controller event id of a press. The extension's press id (kept with the frame in its outbox, so a
 * resend is the same event); an older extension without one: the connection's own id + seq (seq starts again on
 * every socket open, so the connection id keeps a new press after a reconnect from being taken for a duplicate).
 */
export function panelEventId(runId: string, connId: string, m: ClientFrame): string {
  const press = "press_id" in m ? m.press_id : undefined;
  return press ? `panel:${runId}:${press}` : `panel:${runId}:${connId}:${m.seq}`;
}
