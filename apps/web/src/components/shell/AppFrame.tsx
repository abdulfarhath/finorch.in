"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { SHELL_TERMS, slashFocuses } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ActivityPanel } from "./ActivityPanel";
import { ExtBanner, ExtLinkContext, useExtLink } from "./ExtensionLink";
import { NowSlotContext } from "./now-slot";
import { nowPlace, pageHasPanel, showPanel } from "./shell-rules";
import { SideNav } from "./SideNav";

const POLL_MS = 5000;
/** At and above this width the right panel is a side column (shell.css); below it stacks under the page. */
const WIDE = "(min-width: 60.0625rem)";

/**
 * Hallmark shell (FX3.3, Main.html): icon rail · main · right panel. Holds the server-rendered shell data and
 * polls GET /api/shell every 5 s while the tab is visible, so "your turn" and "on mission" stay live.
 * M4 W4: the right panel shows only when something needs the user or a run is live (shell-rules.ts `showPanel`).
 * M4 W6: the extension status is a dot in the rail when fine and a one-line banner on top of main when broken.
 */
export function AppFrame({ initial, extensionId, children }: { initial: ShellData; extensionId: string | null; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [said, setSaid] = useState("");
  const [seen, setSeen] = useState(initial);
  const ext = useExtLink(extensionId);
  // M2 U1: the "now" slot in the panel and how many <NowPortal>s (the chat's live run) want it.
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [localCount, setLocalCount] = useState(0);
  const setLive = useCallback((d: 1 | -1) => setLocalCount((n) => Math.max(0, n + d)), []);
  // null until the media query ran (review fix 11: the "now" content waits for it).
  const [wide, setWide] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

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
      if (!slashFocuses(e, e.target instanceof HTMLElement ? e.target : null)) return;
      e.preventDefault();
      const box = document.getElementById("order") ?? document.getElementById("ask");
      if (box) box.focus();
      else router.push("/");
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  const localLive = localCount > 0;
  const panel = showPanel({
    path: pathname,
    open: data.yourTurn.length + data.pendingRules.length,
    liveRuns: data.onMission.length,
    // On a narrow screen the chat draws its run inline, so it alone does not open the panel.
    localLive,
    wide: wide === true,
  });
  const nowSlot = useMemo(() => {
    const s = panel && wide ? slot : null;
    return { slot: s, setLive, place: nowPlace({ wide, panelPage: pageHasPanel(pathname), slot: !!s }) };
  }, [panel, wide, slot, setLive, pathname]);
  return (
    <NowSlotContext.Provider value={nowSlot}>
      <div className="shell-scroll">
        <div className={`hm app shell${panel ? "" : " two"}`}>
          <SideNav data={data} ext={ext} />
          <main id="main" tabIndex={-1} className="main">
            <ExtBanner ext={ext} />
            <ExtLinkContext.Provider value={ext}>{children}</ExtLinkContext.Provider>
          </main>
          {panel && <ActivityPanel data={data} nowRef={setSlot} localLive={localLive} wide={wide === true} />}
        </div>
        <div role="status" aria-live="polite" className="sr-only">{said}</div>
      </div>
    </NowSlotContext.Provider>
  );
}
