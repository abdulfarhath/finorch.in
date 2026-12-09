"use client";

import { useState } from "react";
import { TRAIL_TERMS } from "@orchesh/shared";
import { saveTrailRetention } from "./trail-actions";

const T = TRAIL_TERMS.retention;
const CHOICES = [30, 90, 365, 0] as const;

/** Lane rules #11: how long the trail of each run is kept. Saved at once. */
export function TrailRetention({ initial }: { initial: number }) {
  const [days, setDays] = useState<number>(initial);
  const [said, setSaid] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function change(want: number) {
    const before = days;
    setSaid(null);
    setPending(true);
    setDays(want);
    try {
      const r = await saveTrailRetention(want);
      if (!r.ok) setDays(before);
      setSaid(r.ok ? T.saved : T.failed);
    } catch {
      setDays(before);
      setSaid(T.failed);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="panel" id="trail-retention" aria-labelledby="trail-retention-h">
      <div className="section-head"><h2 id="trail-retention-h">{T.heading}</h2></div>
      <div className="well card">
        <label className="tpl-fine">
          {T.label}{" "}
          <select className="select" value={days} disabled={pending} aria-describedby="trail-retention-help" onChange={(e) => void change(Number(e.target.value))}>
            {!(CHOICES as readonly number[]).includes(days) && <option value={days}>{T.days(days)}</option>}
            {CHOICES.map((d) => <option key={d} value={d}>{d === 0 ? T.withRun : T.days(d)}</option>)}
          </select>
        </label>
        <p className="note" id="trail-retention-help">{T.help}</p>
        <p className={said === T.failed ? "errline" : "note"} role="status">{said}</p>
      </div>
    </section>
  );
}
