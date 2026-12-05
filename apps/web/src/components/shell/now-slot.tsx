"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * M2 U1/U2: the "now" slot at the top of the right panel (`<div id="panel-now">`). A page (the chat) draws what the
 * agent is doing now into it with <NowPortal>. While a NowPortal is mounted the shell counts a local live run, so
 * the panel (and the slot) shows at once, before the 5 s shell poll sees the run.
 * `slot` is null when there is no panel or the screen is narrow: the content is then drawn inline where it stands.
 */
type NowSlot = { slot: HTMLElement | null; setLive: (delta: 1 | -1) => void };

export const NowSlotContext = createContext<NowSlot>({ slot: null, setLive: () => {} });

export function NowPortal({ children }: { children: ReactNode }) {
  const { slot, setLive } = useContext(NowSlotContext);
  useEffect(() => {
    setLive(1);
    return () => setLive(-1);
  }, [setLive]);
  return slot ? createPortal(children, slot) : <div className="now-inline">{children}</div>;
}
