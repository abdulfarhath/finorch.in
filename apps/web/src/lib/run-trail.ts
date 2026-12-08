/** Lane rules #11: the trail of one run for the page and the export: the SAME rows function for both. RLS: another user's run is RunError not_found. */
import { eq, runs, trailRows, type Tx, type TrailRow } from "@orchesh/db";
import { renderTrailHtml, renderTrailPdf, type TrailHead } from "./trail-export";

export async function loadTrail(tx: Tx, runId: string): Promise<{ head: TrailHead; rows: TrailRow[] }> {
  const rows = await trailRows(tx, runId); // throws not_found first (RLS), before anything else is read
  const [run] = await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, runId));
  return { head: { runId, status: run?.status ?? "", madeAt: new Date().toISOString() }, rows };
}

export type TrailFormat = "html" | "pdf";

/** The export file of a run's trail: body, content type and file name. */
export async function exportTrail(tx: Tx, runId: string, format: TrailFormat) {
  const { head, rows } = await loadTrail(tx, runId);
  if (format === "pdf") return { body: renderTrailPdf(head, rows), type: "application/pdf", name: `run-trail-${runId}.pdf` };
  return { body: new TextEncoder().encode(renderTrailHtml(head, rows)), type: "text/html; charset=utf-8", name: `run-trail-${runId}.html` };
}
