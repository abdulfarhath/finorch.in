"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * M2 U1/U2: the "now" slot at the top of the right panel (`<div id="panel-now">`). A page (the chat) draws what the
 * agent is doing now into it with <NowPortal>. While a NowPortal is mounted the shell counts a local live run, so
 * the panel (and the slot) shows at once, before the 5 s shell poll sees the run.
 * `slot` is null when there is no panel or the screen is narrow: the content is then drawn inline where it stands.
 * `place` (shell-rules.ts nowPlace): "wait" draws nothing yet (width not known, or the wide panel's slot not mounted),
 * so the content never mounts inline and then moves into the panel (its role="status" was announced twice).
 */
type NowSlot = { slot: HTMLElement | null; setLive: (delta: 1 | -1) => void; place: "wait" | "slot" | "inline" };

export const NowSlotContext = createContext<NowSlot>({ slot: null, setLive: () => {}, place: "inline" });

export function NowPortal({ children }: { children: ReactNode }) {
  const { slot, setLive, place } = useContext(NowSlotContext);
  useEffect(() => {
    setLive(1);
    return () => setLive(-1);
  }, [setLive]);
  if (place === "wait") return null;
  return place === "slot" && slot ? createPortal(children, slot) : <div className="now-inline">{children}</div>;
}
