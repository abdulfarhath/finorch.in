"use client";

import { useEffect, useState } from "react";
import { extDownloads } from "@/lib/tell-extension";
import { DownloadsToggleView, type ToggleSaid, type ToggleState } from "./DownloadsToggleView";

/**
 * D-158 (P5b): the switch reads the browser's real state from the extension (the permission is the only record).
 * On: the extension opens its small window and the browser asks; off: the extension removes the permission.
 */
export function DownloadsToggle({ extensionId }: { extensionId: string | null }) {
  const [state, setState] = useState<ToggleState>("checking");
  const [said, setSaid] = useState<ToggleSaid>(null);

  useEffect(() => {
    let live = true;
    void extDownloads(extensionId).then((s) => live && setState(s.kind));
    return () => { live = false; };
  }, [extensionId]);

  async function change(want: boolean) {
    setSaid(null);
    setState(want ? "asking" : "checking");
    const s = await extDownloads(extensionId, want);
    setState(s.kind);
    setSaid(s.kind === "failed" ? "failed" : s.kind === "none" ? null : want && s.kind === "off" ? "refused" : s.kind === "on" ? "turnedOn" : "turnedOff");
  }

  return <DownloadsToggleView state={state} said={said} onChange={(on) => void change(on)} />;
}
