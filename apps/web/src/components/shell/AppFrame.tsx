"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { slashFocuses } from "@orchesh/shared";
import type { ShellData } from "@/lib/shell-data";
import { ShellChatsContext } from "./chats-context";
import { ExtBanner, ExtLinkContext, useExtLink } from "./ExtensionLink";
import { SideNav } from "./SideNav";

const POLL_MS = 5000;

/**
 * Hallmark shell (FX3.3, Main.html): side menu · main. Holds the server-rendered shell data and polls GET /api/shell
 * every 5 s while the tab is visible, so the chat list and the key limit stay fresh.
 * U9 (D-165, owner 6 Dec night): no right panel any more. "your turn" is a card in the chat, and the chat draws its own
 * live line. M4 W6: the extension status is a dot in the menu when fine and a one-line banner on top of main when broken.
 */
export function AppFrame({ initial, extensionId, children }: { initial: ShellData; extensionId: string | null; children: React.ReactNode }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [seen, setSeen] = useState(initial);
  const ext = useExtLink(extensionId);

  // A server render (revalidatePath after an action) brings fresh data: take it.
  if (seen !== initial) {
    setSeen(initial);
    setData(initial);
  }

  useEffect(() => {
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const res = await fetch("/api/shell", { cache: "no-store", redirect: "error" });
        if (res.ok) setData((await res.json()) as ShellData);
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

  return (
    <ShellChatsContext.Provider value={data.chats}>
      <div className="shell-scroll">
        <div className="hm app shell two">
          <SideNav data={data} ext={ext} />
          <main id="main" tabIndex={-1} className="main">
            <ExtBanner ext={ext} />
            <ExtLinkContext.Provider value={ext}>{children}</ExtLinkContext.Provider>
          </main>
        </div>
      </div>
    </ShellChatsContext.Provider>
  );
}
