import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { eq, subagents } from "@orchesh/db";
import { FILES_TERMS, HISTORY_TERMS as T, TERMS, type RecipeStep } from "@orchesh/shared";
import { RunsTable } from "@/components/lists/RunsTable";
import { fmtDay, fmtTok, iso, runNo } from "@/lib/list-format";
import { withRequestUser } from "@/lib/session";
import { liveFiles } from "@/lib/skill-pages";
import { HISTORY_RUNS, loadSubagentHistory } from "@/lib/subagent-history";

export const metadata: Metadata = { title: T.pageTitle };

const isYours = (s: RecipeStep) => s.gate != null || s.by === "gate";

/**
 * History of one subagent (loop 9.9, brief 2.8), reached from the "History" link on Home: its runs, files, usage and
 * saved steps. `/runs`, Settings › Files and Settings › Usage are linked from here only. Step intents and value names, never a value.
 */
export default async function HistoryPage({ params }: { params: Promise<{ subagentId: string }> }) {
  const id = z.uuid().safeParse((await params).subagentId);
  if (!id.success) notFound();

  const data = await withRequestUser(async (tx) => {
    const [sub] = await tx.select({ id: subagents.id, name: subagents.name }).from(subagents).where(eq(subagents.id, id.data));
    if (!sub) return null;
    const history = await loadSubagentHistory(tx, sub.id);
    const live = await liveFiles(tx, sub.id);
    return { sub, ...history, steps: live?.files.recipe.steps ?? [] };
  });
  if (!data) notFound();
  const { sub, runs, files, usage, steps } = data;

  return (
    <>
      <nav className="crumb" aria-label={T.crumb}>
        <Link className="link readout" href={`/skills/${sub.id}`}>{sub.name.toLowerCase()}</Link>
        <span className="muted" aria-hidden="true">/</span>
        <span className="readout" aria-current="page">{T.pageTitle}</span>
      </nav>
      <div className="section-head"><h1>{T.title(sub.name)}</h1></div>

      <section className="panel" aria-labelledby="history-runs">
        <div className="section-head">
          <h2 id="history-runs">{T.runs}</h2>
          <Link className="link readout" href="/runs">{T.allRuns}</Link>
        </div>
        {runs.length === 0 ? <p className="muted small">{T.noRuns}</p> : <RunsTable rows={runs} caption={T.runsCaption(HISTORY_RUNS)} hideSubagent />}
      </section>

      <div className="split">
        <section className="panel" aria-labelledby="history-files">
          <div className="section-head">
            <h2 id="history-files">{T.files}</h2>
            <Link className="link readout" href="/settings/files">{T.allFiles}</Link>
          </div>
          <p className="note">{T.filesNote}</p>
          {files.length === 0 ? <p className="muted small">{T.noFiles}</p> : (
            <ul className="well rows">
              {files.map((f) => {
                const name = FILES_TERMS.evidenceName(FILES_TERMS.kind[f.kind], f.runId ? runNo(f.runId) : "—");
                return (
                  <li key={f.id}>
                    <div className="row-text">
                      <a className="row-title link" href={`/api/files/evidence/${f.id}`} target="_blank" rel="noopener noreferrer"
                        aria-label={FILES_TERMS.openAria(name)}>{name}</a>
                      <time className="readout" dateTime={iso(f.at)}>{fmtDay(f.at)}</time>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="panel" aria-labelledby="history-usage">
          <div className="section-head">
            <h2 id="history-usage">{T.usage}</h2>
            <Link className="link readout" href="/settings/usage">{T.allUsage}</Link>
          </div>
          <p className="readout">{T.usageLine(fmtTok(usage.total), fmtTok(usage.input), fmtTok(usage.output))}</p>
        </section>
      </div>

      <section className="panel" aria-labelledby="history-steps">
        <div className="section-head"><h2 id="history-steps">{T.steps}</h2></div>
        {steps.length === 0 ? <p className="muted small">{T.noSteps}</p> : (
          <ol className="well rows" aria-label={T.stepsCaption}>
            {steps.map((s) => (
              <li key={s.id}>
                <div className="row-text">
                  <span className="row-title">{s.intent}</span>
                  <span className={isYours(s) ? "readout wait" : "readout"}>{isYours(s) ? T.you : `${TERMS.run}, ${s.page}`}</span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </>
  );
}
