import type { Metadata } from "next";
import Link from "next/link";
import { WORKFLOW_UI_TERMS as T } from "@orchesh/shared";
import { ListEmpty } from "@/components/states";
import { fmtWhen } from "@/lib/list-format";
import { withRequestUser } from "@/lib/session";
import { cronToWords } from "@/lib/workflows/editor-model";
import { workflowStore } from "@/lib/workflows/store";
import { StatusMark } from "./StatusMark";

export const metadata: Metadata = { title: T.pageTitle };

/** The workflows list (#5): name, when it runs in words, how many steps, the last run's state. One main button. */
export default async function WorkflowsPage() {
  const rows = await withRequestUser((tx) => workflowStore.list(tx));
  return (
    <div className="wf-page">
      <div className="section-head">
        <h1>{T.listTitle}</h1>
        <Link className="btn btn--primary" href="/workflows/new">{T.newWorkflow}</Link>
      </div>
      <p className="note">{T.listNote}</p>
      {rows.length === 0 ? (
        <ListEmpty text={T.empty} action={{ label: T.newWorkflow, href: "/workflows/new" }} />
      ) : (
        <div className="well tablebox wf-list">
          <table>
            <caption className="sr-only">{T.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{T.colName}</th>
                <th scope="col">{T.colSchedule}</th>
                <th scope="col">{T.colSteps}</th>
                <th scope="col">{T.colLast}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <th scope="row">
                    <Link className="link wf-name" href={`/workflows/${w.id}`}>{w.name}</Link>
                    {w.version != null && <span className="note"> {T.saved(w.version)}</span>}
                  </th>
                  <td>{w.schedule ? cronToWords(w.schedule) : T.onDemand}</td>
                  <td>{T.steps(w.blocks)}</td>
                  <td>
                    {w.lastRun ? (
                      <Link className="link" href={`/workflows/runs/${w.lastRun.id}`}>
                        <StatusMark status={w.lastRun.status} kind="run" /> <span className="note">{fmtWhen(w.lastRun.createdAt)}</span>
                      </Link>
                    ) : <span className="note">{T.never}</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
