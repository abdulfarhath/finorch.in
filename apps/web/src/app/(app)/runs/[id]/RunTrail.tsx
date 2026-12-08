/** @jsxRuntime automatic */
import { Check, ChevronRight, CircleAlert, Hourglass, OctagonMinus, RotateCw, User, type LucideIcon } from "lucide-react";
import { TRAIL_TERMS as T } from "@orchesh/shared";
import type { TrailRow } from "@orchesh/db";
import { trailCells } from "@/lib/trail-export";

/**
 * Lane rules #11: the run's trail as a small timeline (a folded section under the run card): time, action, target,
 * value name, outcome, time taken, repair note. Names and labels only (R2/R3). The same rows the files list.
 */
/** "2026-12-08 12:00:05Z" -> date and time parts (UTC: the same on the server and in the browser). */
const dateOf = (c: string) => c.slice(0, 10);
const timeOf = (c: string) => c.slice(11, 19);

/** One small glyph per outcome code, next to its word (never colour alone). Unknown codes get none. */
const GLYPH: Record<string, LucideIcon> = {
  ok: Check, failed: CircleAlert, check_failed: CircleAlert, rule_stop: OctagonMinus, repaired: RotateCw, human: User, gate: Hourglass,
};

export function RunTrail({ runId, rows }: { runId: string; rows: TrailRow[] }) {
  return (
    <details className="run-details run-trail tpl-more">
      <summary>
        <ChevronRight className="tpl-more__icon" aria-hidden size={14} />
        {T.heading}{rows.length ? ` (${rows.length})` : ""}
      </summary>
      <div className="run-details__body">
        {rows.length === 0 ? <p className="run-note">{T.empty}</p> : (
          <ol className="run-trail__list" aria-label={T.title}>
            {rows.map((r, i) => {
              const c = trailCells(r);
              const day = dateOf(c[1]!);
              const Glyph = GLYPH[r.outcome];
              const newDay = i === 0 || day !== dateOf(trailCells(rows[i - 1]!)[1]!);
              return (
                <li key={r.seq} className={`run-trail__row is-${r.outcome}`}>
                  <time dateTime={r.at}>
                    {newDay && <span className="run-trail__day">{day}</span>}
                    {timeOf(c[1]!)}
                  </time>
                  <span className="run-step">{c[2]}{r.target ? ` · ${r.target}` : ""}</span>
                  {r.valueName && <span className="run-step readout">{r.valueName}</span>}
                  <span className="run-trail__out">
                    {Glyph && <Glyph size={14} aria-hidden />}
                    {T.outcome(r.outcome)}{c[6] ? ` · ${c[6]}` : ""}
                  </span>
                  {r.repairNote && <span className="run-note run-trail__note">{r.repairNote}</span>}
                </li>
              );
            })}
          </ol>
        )}
        <p className="run-note">{T.noValues}</p>
        <p className="run-trail__dl">
          <a href={`/api/runs/${runId}/trail?format=html`}>{T.downloadHtml}</a>{" · "}
          <a href={`/api/runs/${runId}/trail?format=pdf`}>{T.downloadPdf}</a>
        </p>
      </div>
    </details>
  );
}
