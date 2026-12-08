"use client";

/**
 * #5 WORKFLOWS: the run page. A status for every step (icon + word + a plain note), a [Stop] while the run is live,
 * and a polite live region that says each change. Polls the run by a server action every 3 s while live (the same
 * `pollWhileUsed` as the other live pages, so an idle tab does not keep the session alive). Names and plain lines
 * only, never a value (R2).
 */
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { fmtWhen } from "@/lib/list-format";
import { pollWhileUsed } from "@/lib/poll";
import { doneCount, isLiveRun, runChange, type RunJson } from "@/lib/workflows/run-json";
import { pollWorkflowRun, stopWorkflowRun } from "../../actions";
import { StatusMark } from "../../StatusMark";

// shortcut: the run page polls a server action every 3 s — upgrade: push block changes from the engine (SSE)
const POLL_MS = 3000;

export function WorkflowRunLive({ initial }: { initial: RunJson }) {
  const [v, setV] = useState(initial);
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [pending, start] = useTransition();
  const cur = useRef(v);
  cur.current = v;

  useEffect(() => {
    if (!isLiveRun(v.status)) return;
    let gone = false;
    const stop = pollWhileUsed(() => {
      void pollWorkflowRun({ runId: cur.current.id }).then((n) => {
        if (gone || !n) return;
        const line = runChange(cur.current, n);
        if (line) setSaid(line);
        setV(n);
      }).catch(() => { /* the next poll tries again */ });
    }, POLL_MS);
    return () => { gone = true; stop(); };
  }, [v.status]);

  const live = isLiveRun(v.status);
  const { done, total } = doneCount(v);
  const doStop = () => {
    setError(undefined);
    start(async () => {
      const r = await stopWorkflowRun({ runId: v.id });
      if (r.error) { setError(r.error); return; }
      const n = await pollWorkflowRun({ runId: v.id });
      if (n) setV(n);
    });
  };

  return (
    <div className="wf-page">
      <div className="wf-head">
        <Link className="wf-back" href={`/workflows/${v.workflowId}`}><ArrowLeft aria-hidden size={16} />{T.runBack}</Link>
      </div>
      <div className="section-head">
        <h1>{v.workflowName}</h1>
        <StatusMark status={v.status} kind="run" />
      </div>
      <p className="note">
        {T.triggers[v.trigger]}, {fmtWhen(new Date(v.createdAt))}. {T.saved(v.version)}. {T.steps(total)}: {done}/{total}.
      </p>
      <section className="wf-run" aria-label={T.blocksLabel}>
        <ol className="wf-steps">
          {v.blocks.map((b, i) => (
            <li key={b.id} className="wf-step">
              <div className="wf-step__line">
                <span className="wf-step__name">{i + 1}. {b.label} <span className="note">({T.kinds[b.kind]})</span></span>
                <StatusMark status={b.status} kind="block" />
              </div>
              {b.note && <p className="wf-step__note">{b.note}</p>}
              {b.status === "failed" && <p className="wf-step__note">{b.onFail === "continue" ? T.continuesOnFail : T.stopsOnFail}</p>}
              {b.until && (b.status === "running" || b.status === "waiting_owner") && <p className="wf-step__note">{T.until(fmtWhen(new Date(b.until)))}</p>}
              {b.runIds?.map((rid) => (
                <Link key={rid} className="link wf-step__note" href={`/runs/${rid}`}>{T.openSkillRun}</Link>
              ))}
            </li>
          ))}
        </ol>
        {live && (
          <div className="btns">
            <button type="button" className="btn btn--secondary" onClick={doStop} disabled={pending}>{pending ? T.stopping : T.stop}</button>
          </div>
        )}
        {error && <p className="errline" role="alert">{error}</p>}
      </section>
      <p className="wf-said" role="status" aria-live="polite">{said}</p>
    </div>
  );
}
