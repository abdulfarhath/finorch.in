"use client";

import { createContext, useContext, useEffect, useRef, useState } from "react";
import type { Panel } from "@/lib/panel";

const POLL_MS = 5000;

const PanelContext = createContext<Panel | null>(null);

/** Live panel data shared by TopBar and RightPanel (B7.8). */
export function usePanel(): Panel {
  const p = useContext(PanelContext);
  if (!p) throw new Error("usePanel needs <PanelProvider>");
  return p;
}

/** Needs you = runs waiting on the user + due reminders (both are rows in the Needs you tab). */
export const needsYouCount = (p: Panel) => p.needsYou.length + p.reminders.length;

/**
 * Holds the server-rendered panel data and polls GET /api/panel every 5 s while the tab is visible.
 * A polite live region announces only count changes, never every refresh.
 */
export function PanelProvider({ initial, children }: { initial: Panel; children: React.ReactNode }) {
  const [panel, setPanel] = useState(initial);
  const [said, setSaid] = useState("");
  const last = useRef({ needs: needsYouCount(initial), running: initial.running.length });

  useEffect(() => {
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        // The route validates its output with zPanel; a redirect to /login or an error is skipped.
        const res = await fetch("/api/panel", { cache: "no-store", redirect: "error" });
        if (!res.ok) return;
        const next = (await res.json()) as Panel;
        setPanel(next);
        const counts = { needs: needsYouCount(next), running: next.running.length };
        if (counts.needs !== last.current.needs || counts.running !== last.current.running) {
          last.current = counts;
          setSaid(`Needs you: ${counts.needs}. Running: ${counts.running}.`);
        }
      } catch {
        // Offline or signed out: keep the last data, try again on the next tick.
      } finally {
        busy = false;
      }
    }
    const timer = setInterval(refresh, POLL_MS);
    const onVisible = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return (
    <PanelContext.Provider value={panel}>
      {children}
      <div role="status" aria-live="polite" className="sr-only">{said}</div>
    </PanelContext.Provider>
  );
}
