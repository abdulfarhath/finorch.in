"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { SHELL_TERMS } from "@orchesh/shared";
import { EXT_LINK_EVENT, EXT_LINK_TERMS, ensurePaired } from "@/lib/tell-extension";
import { extLevel, type ExtLevel } from "./shell-rules";

/**
 * D-96 automatic pairing, mounted once in the signed-in shell. There is no manual pairing: while this page is open,
 * it keeps the extension connected. It asks the extension for its status on load, when the tab becomes visible or
 * focused, and every 15 seconds while the extension is not connected (an extension reload or the 30-minute idle
 * logout drops the device). When the extension answers and is not paired, it makes a one-time code for the
 * signed-in user and hands it over (never shown). After a failed try it waits 2 minutes before the next code, so the
 * server's limit of 5 codes per 10 minutes is not hit.
 * M4 W6: quiet when fine (a dot in the side nav, <ExtDot>), loud only when broken (a one-line banner at the top of the
 * main column, <ExtBanner>). The words for screen readers stay in one role="status" region in the rail.
 */
const CHECK_MS = 15_000;
const AFTER_FAIL_MS = 120_000;

// One check at a time across mounts: React's dev double effect (strict mode) must not make two codes at once
// (the second would void the first).
let inFlight: ReturnType<typeof ensurePaired> | null = null;
let failedAt = 0;

function check(extensionId: string | null): ReturnType<typeof ensurePaired> {
  inFlight ??= ensurePaired(extensionId, Date.now() - failedAt < AFTER_FAIL_MS).then((r) => {
    if (r.tried && !r.paired) failedAt = Date.now();
    inFlight = null;
    return r;
  });
  return inFlight;
}

export type ExtLink = { said: string; level: ExtLevel };

/**
 * D-run1: the shell's live extension link for pages under it (the run page's "extension" row), so the page and the
 * rail dot always say the same. null outside the signed-in shell.
 */
export const ExtLinkContext = createContext<ExtLink | null>(null);
export const useLiveExt = (): ExtLink | null => useContext(ExtLinkContext);

/** The extension status words and how loud they are. Mounted once, in AppFrame. */
export function useExtLink(extensionId: string | null): ExtLink {
  const [said, setSaid] = useState("");

  useEffect(() => {
    let live = true;
    let connected = false;
    const run = () => {
      if (document.visibilityState !== "visible") return;
      void check(extensionId).then((r) => {
        connected = r.paired;
        if (live) setSaid(r.said);
      });
    };
    run();
    const timer = window.setInterval(() => {
      if (!connected) run();
    }, CHECK_MS);
    // Back on this tab (for example after reloading the extension): check at once, connected or not.
    const onBack = () => run();
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    const onLine = (e: Event) => setSaid(String((e as CustomEvent<unknown>).detail ?? "").slice(0, 300));
    window.addEventListener(EXT_LINK_EVENT, onLine);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
      window.removeEventListener(EXT_LINK_EVENT, onLine);
    };
  }, [extensionId]);

  return { said, level: extLevel(said, EXT_LINK_TERMS) };
}

/**
 * Nav row (M9 H8, owner 6 Dec: "names as well"): a small dot (green = connected, grey = connecting, red = broken) and
 * the word "extension"; the full words in the title and for screen readers. Always mounted, so its role="status"
 * region announces every change, broken ones too (the banner on top of main says how to fix it).
 */
export function ExtDot({ ext }: { ext: ExtLink }) {
  // Review 6 Dec: the status region stays outside the hidden wrapper, so it exists before its first text and screen
  // readers announce that text (a region shown and filled at once is often not read).
  return (
    <>
      <div className="nav-ext" title={ext.said || undefined} hidden={ext.level === "none"}>
        <span className={`nav-ext-dot is-${ext.level}`} aria-hidden="true" />
        <span className="nav-name" aria-hidden="true">{SHELL_TERMS.extension}</span>
      </div>
      <p role="status" className="sr-only">{ext.said}</p>
    </>
  );
}

/** One line at the top of the main column, only when the extension is broken: what is wrong and how to fix it. */
export function ExtBanner({ ext }: { ext: ExtLink }) {
  if (ext.level !== "broken") return null;
  return (
    <div className="shell-ext-banner">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3 2 20h20zM12 10v4M12 17h.01" />
      </svg>
      <p>{ext.said}</p>
    </div>
  );
}
