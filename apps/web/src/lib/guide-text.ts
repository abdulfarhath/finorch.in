/**
 * Text of an uploaded guide (FX5.7 "upload a guide"): pasted text, a .txt / .md file, or a text PDF.
 * The text is only hints for the explorer; it is PII-scanned by the caller before it is stored or sent to the AI.
 */
import { inflateSync } from "node:zlib";

export const GUIDE_MAX_BYTES = 200 * 1024;
export const GUIDE_MAX_CHARS = 20_000;

const unescapePdf = (s: string) =>
  s.replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, c: string) => {
    const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "", f: "", "(": "(", ")": ")", "\\": "\\" };
    return map[c] ?? String.fromCharCode(parseInt(c, 8));
  });

/**
 * Text shown by `Tj` / `TJ` operators in the PDF's content streams (Flate-compressed or plain).
 * Returns "" for a scanned (image) PDF.
 */
// shortcut: naive PDF text extraction (no font encodings, no ToUnicode maps, no object streams) — upgrade: a PDF text library, or the FX4.5 session PDF extractor
export function pdfText(buf: Buffer): string {
  const src = buf.toString("latin1");
  const out: string[] = [];
  for (const m of src.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    let body = Buffer.from(m[1]!, "latin1");
    try {
      body = inflateSync(body);
    } catch {
      // not compressed (or another filter): read as is
    }
    const s = body.toString("latin1");
    for (const op of s.matchAll(/\((?:\\.|[^\\)])*\)\s*Tj|\[[^\]]*\]\s*TJ/g)) {
      const parts = op[0].match(/\((?:\\.|[^\\)])*\)/g) ?? [];
      out.push(parts.map((p) => unescapePdf(p.slice(1, -1))).join(""));
    }
    if (out.join(" ").length > GUIDE_MAX_CHARS) break;
  }
  return out.join(" ").replace(/[^\S\n]+/g, " ").trim();
}

/** Plain text of a guide file by its name / type, or null when the type is not accepted. */
export function guideFileText(name: string, mime: string, buf: Buffer): string | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "pdf" || mime === "application/pdf") return buf.subarray(0, 5).toString("latin1") === "%PDF-" ? pdfText(buf) : null;
  if (["txt", "md", "markdown"].includes(ext) || mime === "text/plain" || mime === "text/markdown") return buf.toString("utf8");
  return null;
}
