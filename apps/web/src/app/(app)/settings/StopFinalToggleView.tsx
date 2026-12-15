import { STOP_FINAL_TERMS as T } from "@orchesh/shared";

/** D-stop: the "Stop before final submit" switch as drawn (no state, no server call: StopFinalToggle holds those). */
export function StopFinalToggleView({ on, pending, said, onChange }: { on: boolean; pending: boolean; said: string | null; onChange: (want: boolean) => void }) {
  return (
    <section className="panel" id="stop-final" aria-labelledby="stop-final-h">
      <div className="section-head"><h2 id="stop-final-h">{T.heading}</h2></div>
      <div className="well card">
        <label className="tpl-fine">
          <input type="checkbox" role="switch" aria-checked={on} aria-describedby="stop-final-help" checked={on} disabled={pending}
            onChange={(e) => onChange(e.target.checked)} />{" "}
          {T.toggle}
        </label>
        <p className="note" id="stop-final-help">{T.help}</p>
        {said && <p className={said === T.failed ? "errline" : "note"} role="status">{said}</p>}
      </div>
    </section>
  );
}
