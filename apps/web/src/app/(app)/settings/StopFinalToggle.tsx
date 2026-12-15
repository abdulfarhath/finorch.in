"use client";

import { useState } from "react";
import { STOP_FINAL_TERMS as T } from "@orchesh/shared";
import { saveStopFinal } from "./stop-final-actions";
import { StopFinalToggleView } from "./StopFinalToggleView";

/** D-stop: "Stop before final submit" (default ON). Saved at once; the words say what it does and what always waits for the owner. */
export function StopFinalToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function change(want: boolean) {
    setSaid(null);
    setPending(true);
    setOn(want);
    try {
      const r = await saveStopFinal(want);
      if (!r.ok) setOn(!want);
      setSaid(r.ok ? T.saved : T.failed);
    } catch {
      setOn(!want);
      setSaid(T.failed);
    } finally {
      setPending(false);
    }
  }

  return <StopFinalToggleView on={on} pending={pending} said={said} onChange={(want) => void change(want)} />;
}
