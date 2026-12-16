/** @jsxRuntime automatic */
import type { ReactNode } from "react";
import Link from "next/link";
import { CREDITS_PAGE_TERMS as T, fmtCredits, type CreditKind } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";

export type CreditLine = { id: string; kind: CreditKind; amount: number; createdAt: Date; runId: string | null };
export type CreditsData = {
  on: boolean;
  money: { total: number; held: number };
  plan: { name: string; credits: number };
  lines: readonly CreditLine[];
  shown: number;
};

const when = (d: Date) => d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).toLowerCase();
const signed = (n: number) => (n > 0 ? `+${fmtCredits(n)}` : n < 0 ? `−${fmtCredits(-n)}` : "0");

/**
 * Settings > Credits, hook-free (renders in a unit test): the balance with what running tasks hold, the plan, the buy
 * slot, the stop-above slot, and the read-only ledger history (newest first, each line's task linked).
 */
export function CreditsView({ data, buy, stop }: { data: CreditsData; buy: ReactNode; stop: ReactNode }) {
  return (
    <>
      <section className="well card" aria-labelledby="credits-h">
        <div className="section-head"><h2 id="credits-h">{T.balanceHeading}</h2></div>
        <div className="figure">
          <span className="small muted">{T.balanceLabel}</span>
          <span className="value">{fmtCredits(Math.max(0, data.money.total))}</span>
        </div>
        {data.money.held > 0 && <p className="readout">{T.heldLine(fmtCredits(data.money.held))}</p>}
        <p className="readout">{T.planLine(data.plan.name, fmtCredits(data.plan.credits))}</p>
        <p className="note">{T.resetLine} {T.ownKeyNote}</p>
        {!data.on && <p className="note">{T.offNote}</p>}
        {buy}
      </section>

      {stop}

      <section className="panel" aria-labelledby="credit-history-h">
        <div className="section-head"><h2 id="credit-history-h">{T.historyHeading}</h2></div>
        {data.lines.length === 0 ? (
          <ListEmpty text={T.historyEmpty} />
        ) : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.cols.when}</th>
                  <th scope="col">{T.cols.what}</th>
                  <th scope="col" className="num">{T.cols.amount}</th>
                </tr>
              </thead>
              <tbody>
                {data.lines.map((l) => (
                  <tr key={l.id}>
                    <td className="readout">{when(l.createdAt)}</td>
                    <th scope="row">
                      {T.kinds[l.kind]}
                      {l.runId && <> · <Link className="link" href={`/runs/${l.runId}`}>{T.taskLink}</Link></>}
                    </th>
                    <td className={l.amount > 0 ? "num readout live" : "num readout"}>{signed(l.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data.lines.length >= data.shown && <p className="note">{T.historyNote(data.shown)}</p>}
      </section>
    </>
  );
}
