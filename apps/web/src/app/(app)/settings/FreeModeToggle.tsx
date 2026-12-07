"use client";

import { useState } from "react";
import { FREE_TERMS as T } from "@orchesh/shared";
import { saveFreeMode } from "./free-mode-actions";

/** D-free: the one switch. Saved at once; the words say what it does and what stays the owner's. */
export function FreeModeToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function change(want: boolean) {
    setSaid(null);
    setPending(true);
    setOn(want);
    try {
      const r = await saveFreeMode(want);
      if (!r.ok) setOn(!want);
      setSaid(r.ok ? T.saved : T.failed);
    } catch {
      setOn(!want);
      setSaid(T.failed);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" id="free-mode" aria-labelledby="free-mode-h">
      <div className="section-head"><h2 id="free-mode-h">{T.heading}</h2></div>
      <div className="well card">
        <label className="tpl-fine">
          <input type="checkbox" role="switch" aria-checked={on} aria-describedby="free-mode-help" checked={on} disabled={pending}
            onChange={(e) => void change(e.target.checked)} />{" "}
          {T.toggle}
        </label>
        <p className="note" id="free-mode-help">{T.help}</p>
        {said && <p className={said === T.failed ? "errline" : "note"} role="status">{said}</p>}
      </div>
    </section>
  );
}
