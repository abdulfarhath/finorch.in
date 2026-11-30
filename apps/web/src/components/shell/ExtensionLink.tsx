"use client";

import { useEffect, useState } from "react";
import { EXT_LINK_EVENT, ensurePaired } from "@/lib/tell-extension";

/**
 * D-96 automatic pairing, mounted once in the signed-in shell. There is no manual pairing: while this page is open,
 * it keeps the extension connected. It asks the extension for its status on load, when the tab becomes visible or
 * focused, and every 15 seconds while the extension is not connected (an extension reload or the 30-minute idle
 * logout drops the device). When the extension answers and is not paired, it makes a one-time code for the
 * signed-in user and hands it over (never shown). After a failed try it waits 2 minutes before the next code, so the
 * server's limit of 5 codes per 10 minutes is not hit. A quiet status line.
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

export function ExtensionLink({ extensionId }: { extensionId: string | null }) {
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

  if (!said) return null;
  return (
    <p role="status" className="small shell-ext-link">
      {said}
    </p>
  );
}
