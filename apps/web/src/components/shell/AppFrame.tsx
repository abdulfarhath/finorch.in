"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ActivityPanel } from "./ActivityPanel";
import { ExtensionLink } from "./ExtensionLink";
import { SideNav } from "./SideNav";

const POLL_MS = 5000;
/** Pages drawn without the activity panel (".app.two" in the design: settings, welcome, states, templates). */
const NO_PANEL = ["/settings", "/welcome", "/states", "/skills/templates"];

/**
 * Hallmark shell (FX3.3, Main.html): side nav · main · right panel. Holds the server-rendered shell data and
 * polls GET /api/shell every 5 s while the tab is visible, so "your turn" and "on mission" stay live.
 */
export function AppFrame({ initial, extensionId, children }: { initial: ShellData; extensionId: string | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [said, setSaid] = useState("");
  const [seen, setSeen] = useState(initial);

  // A server render (revalidatePath after an action) brings fresh data: take it.
  if (seen !== initial) {
    setSeen(initial);
    setData(initial);
  }

  useEffect(() => {
    let busy = false;
    let last = { turn: initial.yourTurn.length + initial.pendingRules.length, live: initial.onMission.length };
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch("/api/shell", { cache: "no-store", redirect: "error" });
        if (!res.ok) return;
        const next = (await res.json()) as ShellData;
        setData(next);
        const now = { turn: next.yourTurn.length + next.pendingRules.length, live: next.onMission.length };
        if (now.turn !== last.turn || now.live !== last.live) {
          last = now;
          // Polite live region: count changes only, never every refresh.
          setSaid(SHELL_TERMS.announce(now.turn, now.live));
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
  }, []); // start the poll once; `last` is seeded from the first render

  // "/" focuses the order box (#order, or the old chat's #ask) from anywhere; elsewhere it opens the command deck.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      e.preventDefault();
      const box = document.getElementById("order") ?? document.getElementById("ask");
      if (box) box.focus();
      else router.push("/");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  // /runs/<id> draws its own right column (this run, control, your turn: RunTraining.html).
  const panel = !NO_PANEL.some((p) => pathname === p || pathname.startsWith(`${p}/`)) && !/^\/runs\/[^/]+$/.test(pathname);
  return (
    <div className="shell-scroll">
      <div className={`hm app shell${panel ? "" : " two"}`}>
        <SideNav data={data} />
        <main id="main" tabIndex={-1} className="main">
          {children}
          <ExtensionLink extensionId={extensionId} />
        </main>
        {panel && <ActivityPanel data={data} />}
      </div>
      <div role="status" aria-live="polite" className="sr-only">{said}</div>
    </div>
  );
}
