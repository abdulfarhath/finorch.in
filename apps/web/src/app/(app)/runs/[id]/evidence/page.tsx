import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Camera, CameraOff, FileText, Receipt } from "lucide-react";
import { z } from "zod";
import { eq, runs, skills, subagents } from "@orchesh/db";
import { DOWNLOADS_TERMS, RUN_TERMS } from "@orchesh/shared";
import { KIND_LABEL, MISSING_REASON_TEXT, listEvidence, listMissingEvidence } from "@/lib/evidence";
import { evidenceRowView } from "@/lib/evidence-download";
import { withRequestUser } from "@/lib/session";

const T = RUN_TERMS.evidencePage;
const D = DOWNLOADS_TERMS.evidence;

export const metadata: Metadata = { title: RUN_TERMS.evidencePage.title };

const fmtTime = (d: Date) => d.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });
const KIND_ICON = { screenshot: Camera, receipt: Receipt } as const;

/** A run's evidence: masked screenshots and receipts (docs/03 §5), and (D-158) files the site downloaded. Each view opens the file from the BlobStore. */
export default async function RunEvidencePage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const runId = id.data;

  const data = await withRequestUser(async (tx) => {
    const [run] = await tx.select({ status: runs.status, goal: runs.goal, subagentName: subagents.name })
      .from(runs)
      .leftJoin(skills, eq(skills.id, runs.skillId))
      .leftJoin(subagents, eq(subagents.id, skills.subagentId))
      .where(eq(runs.id, runId))
      .limit(1);
    return run ? { run, items: await listEvidence(tx, runId), missing: await listMissingEvidence(tx, runId) } : null;
  });
  if (!data) notFound();
  const { run, items, missing } = data;
  // One list in time order: what was captured and what was not.
  const rows = [
    ...items.map((e) => ({ at: e.createdAt, e, m: null })),
    ...missing.map((m) => ({ at: m.at, e: null, m })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());

  return (
    <>
      <div className="section-head"><h1>{T.title}</h1></div>
      <p className="note">{T.runState(run.subagentName ?? run.goal ?? T.training, run.status)}</p>
      <p className="note">{T.masked}</p>

      <section aria-labelledby="evidence-heading" className="panel">
        <h2 id="evidence-heading" className="row-title">{T.heading}</h2>
        {rows.length === 0 ? (
          <p className="note">{T.none}</p>
        ) : (
          <div className="well tablebox">
            <table>
              <caption className="sr-only">{T.caption}</caption>
              <thead>
                <tr>
                  <th scope="col">{T.cols.kind}</th>
                  <th scope="col">{T.cols.step}</th>
                  <th scope="col">{T.cols.time}</th>
                  <th scope="col">{T.cols.hash}</th>
                  <th scope="col"><span className="sr-only">{T.cols.actions}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ e, m }) => {
                  if (m) {
                    // U3: icon + word + colour. Amber = the user can fix it; red = it failed.
                    const tone = m.reason === "no_grant" || m.reason === "not_visible" ? "wait" : "err";
                    return (
                      <tr key={`m${m.seq}`}>
                        <td>
                          <span className={`tpl-state readout ${tone}`}>
                            <CameraOff aria-hidden size={16} />
                            {m.kind === "receipt" ? T.noReceipt : m.kind === "download" ? D.noFile : T.noScreenshot}
                          </span>
                        </td>
                        <td className="readout">{m.stepId ?? "—"}</td>
                        <td className="readout">{fmtTime(m.at)}</td>
                        <td colSpan={2}>{m.reason ? MISSING_REASON_TEXT[m.reason] : T.noReason}</td>
                      </tr>
                    );
                  }
                  const Icon = KIND_ICON[e.kind as keyof typeof KIND_ICON] ?? FileText;
                  // D-158: a kept download shows its file name and opens through the files route.
                  const { label, name, href } = evidenceRowView(e, KIND_LABEL);
                  return (
                    <tr key={e.id}>
                      <td>
                        <span className="tpl-state">
                          <Icon aria-hidden size={16} className="muted" />
                          {name ?? label}
                        </span>
                      </td>
                      <td className="readout">{e.stepId ?? "—"}</td>
                      <td className="readout">{fmtTime(e.createdAt)}</td>
                      <td className="readout" title={e.sha256}>{e.sha256.slice(0, 12)}…</td>
                      <td className="act">
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn--secondary btn--sm"
                          aria-label={name ? D.openLabel(name, fmtTime(e.createdAt)) : T.viewLabel(label.toLowerCase(), fmtTime(e.createdAt))}
                        >
                          {name ? D.open : T.view}
                        </a>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
