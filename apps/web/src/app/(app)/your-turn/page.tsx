import type { Metadata } from "next";
import { PAGES_TERMS as T } from "@orchesh/shared";
import { RuleRow, YourTurnRow } from "@/components/shell/ActivityPanel";
import { ListEmpty } from "@/components/states";
import { loadShell } from "@/lib/shell-data";

export const metadata: Metadata = { title: T.yourTurnTitle };

/**
 * Your turn (menu plan, owner 6 Dec 2026): one list of everything waiting on the user, the same rows as the activity
 * panel (each opens the run's chat card or run page), then the sites waiting for an allow / deny answer.
 */
export default async function YourTurnPage() {
  const data = await loadShell();
  const none = data.yourTurn.length === 0 && data.pendingRules.length === 0;
  return (
    <>
      <div className="section-head"><h1>{T.yourTurnTitle}</h1></div>
      <p className="note">{T.yourTurnNote}</p>
      {none ? (
        <ListEmpty text={T.yourTurnNone} />
      ) : (
        <>
          {data.yourTurn.length > 0 && <ul className="well rows">{data.yourTurn.map((i) => <YourTurnRow key={i.runId} item={i} />)}</ul>}
          {data.pendingRules.length > 0 && (
            <section className="panel" aria-labelledby="yt-rules">
              <div className="section-head"><h2 id="yt-rules">{T.rulesHead}</h2></div>
              <ul className="well rows">{data.pendingRules.map((r) => <RuleRow key={r.id} rule={r} />)}</ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
