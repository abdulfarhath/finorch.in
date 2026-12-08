// Feature #8 test bed: CA-style file work under /lite (same lite login as the other /lite pages).
//   /lite/returns            period select + "Download GSTR-2B" (server download), "Download challan" (server PDF link),
//                            "Download summary (CSV)" (page-made blob: URL, like many portals)
//   /lite/download/<kind>    gstr2b | challan | summary | ack   (Content-Disposition: attachment)
//   /lite/upload             "Upload GSTR-2B (PDF)" file input, Upload, Submit (checks %PDF magic and 10 MB)
//   /lite/upload/ack         ARN + "Download acknowledgement"
// Synthetic only (W7): the GSTIN is a canary value. Page text and labels are static (R3): the GSTIN and the period
// appear only inside the file bytes and in form values. Files are generated, never stored; uploads stay in memory.
import { createHash } from "node:crypto";
import { CANARY } from "@orchesh/shared";
import { esc, form } from "./pages.ts";

export interface LiteDownload { name: string; type: string; bytes: Buffer }
export type FileOut = { html: string; status?: number } | { go: string } | { download: LiteDownload };
export interface FileState {
  /** The file of the last accepted upload (memory only, gone with the session). */
  uploaded?: { name: string; size: number; sha: string };
  /** ARN after Submit. */
  arn?: string;
}

export const MAX_UPLOAD = 10 * 1024 * 1024;
export const GSTIN = CANARY.CANARY_GSTIN_1;
export const PERIODS: readonly { value: string; label: string }[] = [
  { value: "042026", label: "April 2026" },
  { value: "052026", label: "May 2026" },
  { value: "062026", label: "June 2026" },
];
const periodOk = (p: string | null): p is string => !!p && PERIODS.some((x) => x.value === p);
const digits = (seed: string, n: number) => BigInt("0x" + createHash("sha256").update(seed).digest("hex")).toString().slice(0, n);

/** A small valid one-page PDF (xref offsets computed), same input gives the same bytes. */
export function makePdf(lines: readonly string[]): Buffer {
  const esc2 = (t: string) => t.replace(/[\\()]/g, (c) => `\\${c}`);
  const stream = `BT /F1 12 Tf 50 780 Td 16 TL ${lines.map((l) => `(${esc2(l)}) Tj T*`).join(" ")} ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export const gstr2bPdf = (period: string) =>
  makePdf(["SYNTHETIC GSTR-2B (test file, not a real return)", `GSTIN: ${GSTIN}`, `Return period: ${period}`, "Taxable value: 100000.00", "ITC available: 18000.00"]);
export const challanPdf = (period: string) =>
  makePdf(["SYNTHETIC PAYMENT CHALLAN (PMT-06, test file)", `GSTIN: ${GSTIN}`, `Return period: ${period}`, `CPIN: ${digits("cpin" + period, 14)}`, "Amount: 18000.00"]);
export const summaryCsv = (period: string) =>
  `gstin,period,section,taxable_value,igst\r\n${GSTIN},${period},B2B,100000.00,18000.00\r\n${GSTIN},${period},CDNR,0.00,0.00\r\n`;
export const arnOf = (sha: string) => `AK${digits("arn" + sha, 12)}`;
export const ackPdf = (arn: string) => makePdf(["SYNTHETIC ACKNOWLEDGEMENT (test file)", `GSTIN: ${GSTIN}`, `ARN: ${arn}`, "Status: Submitted"]);

const dl = (name: string, type: string, bytes: Buffer): FileOut => ({ download: { name, type, bytes } });
const notFound = (): FileOut => ({ html: "<p>This page does not exist.</p>", status: 404 });
const sha12 = (sha: string) => sha.slice(0, 12);

function returns(): string {
  const opts = PERIODS.map((p) => `<option value="${p.value}">${esc(p.label)}</option>`).join("");
  // The blob download is page-made: JS builds a Blob and clicks an <a download> (the CSV text is the server's, per period).
  const csv = JSON.stringify(Object.fromEntries(PERIODS.map((p) => [p.value, summaryCsv(p.value)]))).replace(/</g, "\\u003c");
  return `<form method="get" action="/lite/download/gstr2b" novalidate>
<div class="field req"><label for="f_period">Return period</label><select id="f_period" name="period">${opts}</select></div>
<div class="actions"><button type="submit">Download GSTR-2B</button></div></form>
<p><a id="challan" href="/lite/download/challan?period=${PERIODS[0]!.value}">Download challan</a></p>
<p><button type="button" id="blob-csv">Download summary (CSV)</button></p>
<p><a href="/lite/upload">Upload document</a></p>
<script>
(function(){var CSV=${csv},sel=document.getElementById("f_period");
sel.addEventListener("change",function(){document.getElementById("challan").href="/lite/download/challan?period="+encodeURIComponent(sel.value)});
document.getElementById("blob-csv").addEventListener("click",function(){
var b=new Blob([CSV[sel.value]],{type:"text/csv"}),u=URL.createObjectURL(b),a=document.createElement("a");
a.href=u;a.download="Summary_"+sel.value+".csv";document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(u)},1000)})})();
</script>`;
}

const field = (err?: string) =>
  `<div class="field req"><label for="f_gstr2b">Upload GSTR-2B (PDF)</label><input type="file" id="f_gstr2b" name="gstr2b" accept=".pdf"${err ? ` aria-invalid="true" aria-describedby="f_gstr2b_err"` : ""}>` +
  `<span class="hint">PDF, up to 10 MB</span>${err ? `<p class="field_error" id="f_gstr2b_err" role="alert">${esc(err)}</p>` : ""}</div>`;

function upload(fs: FileState, post: boolean, body: URLSearchParams, uploads: ReadonlyMap<string, { name: string; bytes: Buffer }>): { html: string } | { go: string } {
  let err: string | undefined;
  if (post) {
    const up = uploads.get("gstr2b");
    if (up) {
      if (up.bytes.length > MAX_UPLOAD) err = "File is larger than 10 MB";
      else if (up.bytes.subarray(0, 5).toString("latin1") !== "%PDF-") err = "Upload a PDF file";
      else fs.uploaded = { name: up.name, size: up.bytes.length, sha: createHash("sha256").update(up.bytes).digest("hex") };
    }
    if (!err && body.get("action") === "submit") {
      if (!fs.uploaded) err = "Upload the GSTR-2B file first";
      else {
        fs.arn = arnOf(fs.uploaded.sha);
        return { go: "/lite/upload/ack" };
      }
    }
  }
  const u = fs.uploaded;
  const status = u ? `<p role="status">Uploaded: ${esc(u.name)} (${u.size} bytes, sha256 ${sha12(u.sha)})</p>` : "";
  const buttons = `<button type="submit" name="action" value="upload">Upload</button><button type="submit" name="action" value="submit">Submit</button>`;
  return { html: status + form(field(err), buttons) };
}

/** `main` wraps a page body (lite.ts `page`). Returns undefined when the path is not a file page. */
export function fileRoute(
  fs: FileState, path: string, post: boolean, body: URLSearchParams, uploads: ReadonlyMap<string, { name: string; bytes: Buffer }>,
  q: URLSearchParams, page: (title: string, main: string) => FileOut,
): FileOut | undefined {
  if (path === "/lite/returns") return page("Returns", returns());
  if (path === "/lite/upload") {
    const r = upload(fs, post, body, uploads);
    return "go" in r ? r : page("Upload document", r.html);
  }
  if (path === "/lite/upload/ack") {
    if (!fs.arn) return { go: "/lite/upload" };
    return page("Acknowledgement",
      `<p role="status">Your document is submitted.</p><p>ARN: <strong>${esc(fs.arn)}</strong></p>` +
      `<form method="get" action="/lite/download/ack"><div class="actions"><button type="submit">Download acknowledgement</button></div></form>`);
  }
  const m = /^\/lite\/download\/([a-z0-9]+)$/.exec(path);
  if (!m) return undefined;
  const period = q.get("period");
  switch (m[1]) {
    case "gstr2b": return periodOk(period) ? dl(`GSTR2B_${period}.pdf`, "application/pdf", gstr2bPdf(period)) : notFound();
    case "challan": return periodOk(period) ? dl(`Challan_${period}.pdf`, "application/pdf", challanPdf(period)) : notFound();
    case "summary": return periodOk(period) ? dl(`Summary_${period}.csv`, "text/csv", Buffer.from(summaryCsv(period))) : notFound();
    case "ack": return fs.arn ? dl(`Acknowledgement_${fs.arn}.pdf`, "application/pdf", ackPdf(fs.arn)) : notFound();
  }
  return notFound();
}
