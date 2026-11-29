import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { SessionError } from "@orchesh/db";
import { SESSION_TERMS as T, TERMS, zSessionValueName } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { ListEmpty } from "@/components/states";
import { MODE_WORD, RUN_STATUS } from "@/lib/run-words";
import { readSession } from "@/lib/sessions";
import { withRequestUser } from "@/lib/session";
import { runNo, shortName, sizeShort, whenShort } from "../format";
import { DeleteSession, FilesPanel, SessionTitle, ValuesTable, type FileView, type ValueView } from "./SessionParts";

export const metadata: Metadata = { title: T.pageTitle };

const TONE = { green: "readout live", amber: "readout wait", red: "errline", dim: "readout" } as const;

/** Session page (FX4.5 b, Session.html): values (never shown unless revealed one by one), files, runs, rename, delete. */
export default async function SessionPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ value?: string | string[] }>;
}) {
  const id = z.uuid().safeParse((await params).id);
  const hl = zSessionValueName.safeParse((await searchParams).value);
  if (!id.success) notFound();
  const data = await withRequestUser((tx) => readSession(tx, id.data)).catch((e) => {
    if (e instanceof SessionError && e.code === "not_found") return null;
    throw e;
  });
  if (!data) notFound();
  const { session, values, files, runs } = data;
  const filled = values.filter((v) => v.filled).length;
  const fileName = new Map(files.map((f) => [f.name, f.fileName]));

  const valueRows: ValueView[] = values.map((v) => ({
    name: v.name,
    short: shortName(v.name),
    label: v.label,
    from: v.source === "upload" ? T.source.upload(v.fromFile ? (fileName.get(v.fromFile) ?? shortName(v.fromFile)) : null)
      : v.source === "you" ? T.source.you : T.source.ai_ask,
    state: !v.filled ? "empty" : v.valid ? "filled" : "invalid",
  }));
  const fileRows: FileView[] = files.map((f) => ({
    id: f.id, name: f.name, fileName: f.fileName, size: sizeShort(f.size), added: whenShort(f.updatedAt), addedIso: f.updatedAt.toISOString(),
  }));

  return (
    <>
      <nav className="crumb" aria-label="Breadcrumb">
        <Link className="link readout" href="/">{TERMS.home}</Link> <span className="muted" aria-hidden="true">/</span>{" "}
        <Link className="link readout" href="/sessions">{T.listTitle}</Link> <span className="muted" aria-hidden="true">/</span>{" "}
        <span className="readout" aria-current="page">{T.pageTitle}</span>
      </nav>

      <section className="hero">
        <Avatar role="orchestrator" size={96} decorative />
        <div className="hero-text">
          <SessionTitle sessionId={session.id} title={session.title} />
          <div className="meta">
            <span className="readout">{T.started(whenShort(session.createdAt))}</span>
            <span className="readout">{T.runCount(runs.length)}</span>
            <span className="readout">{T.dataCount(filled, files.length)}</span>
          </div>
        </div>
      </section>

      <ValuesTable sessionId={session.id} rows={valueRows} highlight={hl.success ? hl.data : undefined} />

      <FilesPanel sessionId={session.id} rows={fileRows} />

      <section className="panel" aria-labelledby="session-runs">
        <div className="section-head"><h2 id="session-runs">{T.runsTitle}</h2></div>
        {runs.length === 0 ? <ListEmpty text={T.noRuns} /> : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.cols.run}</th>
                  <th scope="col">{T.cols.soldier}</th>
                  <th scope="col">{T.cols.mode}</th>
                  <th scope="col">{T.cols.state}</th>
                  <th scope="col" className="num">{T.cols.started}</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((r) => {
                  const st = RUN_STATUS[r.status];
                  return (
                    <tr key={r.id}>
                      <th scope="row"><Link className="link readout" href={`/runs/${r.id}`}>{`${TERMS.run} ${runNo(r.id)}`}</Link></th>
                      <td>{r.soldier ?? (r.mode === "training" ? T.training : "—")}</td>
                      <td className="readout">{MODE_WORD[r.mode].toLowerCase()}</td>
                      <td className={TONE[st.tone]}>{st.word.toLowerCase()}</td>
                      <td className="num readout"><time dateTime={r.createdAt.toISOString()}>{whenShort(r.createdAt)}</time></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <p className="note">{T.note}</p>

      <DeleteSession sessionId={session.id} />
    </>
  );
}
