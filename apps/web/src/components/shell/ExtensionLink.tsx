"use client";

import { useEffect, useState } from "react";
import { EXT_LINK_EVENT, ensurePaired } from "@/lib/tell-extension";

/**
 * D-96 automatic pairing, mounted once in the signed-in shell. On page load: ask the extension for its status; when it
 * answers and is not paired, make a one-time code for the signed-in user and hand it over (no typing, no settings
 * visit). At most one automatic try per page load (the start path may try once more per start). A quiet status line.
 */
// One automatic try per page load: module state lives until the next full load, and React's dev double effect
// (strict mode) must not make two codes (the second would void the first).
let onLoad: ReturnType<typeof ensurePaired> | null = null;

export function ExtensionLink({ extensionId }: { extensionId: string | null }) {
  const [said, setSaid] = useState("");

  useEffect(() => {
    let live = true;
    void (onLoad ??= ensurePaired(extensionId)).then((r) => {
      if (live) setSaid(r.said);
    });
    const onLine = (e: Event) => setSaid(String((e as CustomEvent<unknown>).detail ?? "").slice(0, 300));
    window.addEventListener(EXT_LINK_EVENT, onLine);
    return () => {
      live = false;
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
