/**
 * Lane rules #11: the run trail as a file. HTML (one self-contained, escaped document) and PDF (a small hand-written
 * PDF 1.4, Helvetica, no dependency). Both are built from the SAME rows (`trailRows`, packages/db/src/trail.ts) as the
 * run page timeline, so an export matches the log row for row. Names and labels only: the rows hold no value (R2/R3).
 */
import type { TrailRow } from "@orchesh/db";
import { TRAIL_TERMS as T } from "@orchesh/shared";

export interface TrailHead {
  runId: string;
  status: string;
  /** ISO time the file was made. */
  madeAt: string;
}

/** The text of one row, the same in the HTML cells and the PDF lines. */
export function trailCells(r: TrailRow): string[] {
  return [
    String(r.seq),
    r.at.replace("T", " ").replace(/\.\d+Z$/, "Z"),
    T.action(r.action),
    r.target ?? "",
    r.valueName ?? "",
    T.outcome(r.outcome),
    r.ms == null ? "" : `${r.ms} ms`,
    r.repairNote ?? "",
  ];
}

export const trailHeads = (): string[] => [T.colNo, T.colTime, T.colAction, T.colTarget, T.colValue, T.colOutcome, T.colMs, T.colNote];

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]!);

export function renderTrailHtml(head: TrailHead, rows: TrailRow[]): string {
  const th = trailHeads().map((h) => `<th>${escapeHtml(h)}</th>`).join("");
  const body = rows.map((r) => `<tr>${trailCells(r).map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(T.title)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px}p{color:#555}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;font-size:13px}th{background:#f3f3f3}</style>
</head><body>
<h1>${escapeHtml(T.title)}</h1>
<p>${escapeHtml(T.runLine(head.runId, head.status))}<br>${escapeHtml(T.madeLine(head.madeAt))}<br>${escapeHtml(T.noValues)}</p>
<table><thead><tr>${th}</tr></thead><tbody>
${body}
</tbody></table>
</body></html>
`;
}

// ── PDF 1.4 ────────────────────────────────────────────────────────────────

const LINES_PER_PAGE = 52;
const LINE_CHARS = 110;

/** ASCII-safe PDF string body: anything outside printable ASCII becomes "?", then ( ) \ are escaped. */
export const pdfText = (s: string) => s.replace(/[^\x20-\x7e]/g, "?").replace(/([()\\])/g, "\\$1");

/** The lines a PDF prints: heading, run line, then one line per row (cells joined by " | "), wrapped at LINE_CHARS. */
export function trailPdfLines(head: TrailHead, rows: TrailRow[]): string[] {
  const out = [T.title, T.runLine(head.runId, head.status), T.madeLine(head.madeAt), T.noValues, ""];
  out.push(trailHeads().join(" | "));
  for (const r of rows) {
    const line = trailCells(r).join(" | ");
    for (let i = 0; i < line.length || i === 0; i += LINE_CHARS) out.push((i ? "    " : "") + line.slice(i, i + LINE_CHARS));
  }
  return out.map((l) => l.replace(/[^\x20-\x7e]/g, "?"));
}

export function renderTrailPdf(head: TrailHead, rows: TrailRow[]): Uint8Array {
  const lines = trailPdfLines(head, rows);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += LINES_PER_PAGE) pages.push(lines.slice(i, i + LINES_PER_PAGE));
  if (!pages.length) pages.push([]);
  // Objects: 1 catalog, 2 pages, 3 font, then per page: page object, content stream.
  const objs: string[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  pages.forEach((ls, i) => {
    const stream = `BT /F1 9 Tf 12 TL 40 800 Td\n${ls.map((l) => `(${pdfText(l)}) Tj T*`).join("\n")}\nET`;
    objs[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objs[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objs.length; n++) {
    offsets[n] = pdf.length; // all ASCII: characters = bytes
    pdf += `${n} 0 obj\n${objs[n]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objs.length; n++) pdf += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}
