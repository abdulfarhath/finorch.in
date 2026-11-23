/**
 * Text layer of a PDF, on the server, with no AI and no dependency (FX4.5 d, DATA_MODEL §4).
 *
 * shortcut: a small reader of page content streams (uncompressed or FlateDecode) and their text operators
 * (Tj, TJ, ', "), strings read as PDFDocEncoding / UTF-16BE only. Fonts with their own encodings (Identity-H,
 * subset CMaps) give no usable text, and object streams / other filters are skipped, so such PDFs read as
 * "no text found" and the AI asks for the values instead. — upgrade: use a pinned PDF text library
 * (for example pdfjs-dist) with ToUnicode CMaps when one is approved as a dependency.
 *
 * PRIVACY: the text is returned to the caller only (value extraction); it is never logged, stored or sent.
 */
import { inflateSync } from "node:zlib";

const MAX_STREAMS = 2000;
const MAX_STREAM_OUT = 8 * 1024 * 1024; // per inflated stream (zip-bomb guard)
const MAX_TOTAL_OUT = 32 * 1024 * 1024;
const MAX_TEXT = 2 * 1024 * 1024;

/** true when the bytes start like a PDF. */
export const isPdf = (b: Buffer) => b.subarray(0, 5).toString("latin1") === "%PDF-";

/** Skip streams that never hold page text. */
const NOT_TEXT = /\/Subtype\s*\/(Image|XML|Type1C|CIDFontType0C|OpenType)|\/Type\s*\/(XRef|ObjStm|Metadata|EmbeddedFile|XObject)|\/Length[123]\b|\/FontFile/;

function streamBodies(pdf: Buffer): Buffer[] {
  const src = pdf.toString("latin1"); // 1 char = 1 byte, so string offsets are byte offsets
  const out: Buffer[] = [];
  let total = 0;
  let from = 0;
  for (let n = 0; n < MAX_STREAMS; n++) {
    const at = src.indexOf("stream", from);
    if (at < 0) break;
    from = at + 6;
    if (src.startsWith("endstream", at - 3)) continue;
    let start = at + 6;
    if (src[start] === "\r") start++;
    if (src[start] !== "\n") continue; // "stream" must end its line
    start++;
    const end = src.indexOf("endstream", start);
    if (end < 0) break;
    from = end + 9;
    const dictAt = src.lastIndexOf("obj", at);
    const dict = dictAt >= 0 ? src.slice(dictAt, at) : "";
    if (NOT_TEXT.test(dict)) continue;
    const filter = /\/Filter\s*(\[\s*)?\/(\w+)(\s*\/\w+)?/.exec(dict);
    let body = pdf.subarray(start, end);
    if (filter) {
      if (filter[2] !== "FlateDecode" || filter[3]) continue; // other or chained filters: not read
      try {
        body = inflateSync(body, { maxOutputLength: MAX_STREAM_OUT });
      } catch {
        continue; // broken or too large: skip this stream
      }
    }
    total += body.length;
    if (total > MAX_TOTAL_OUT) break;
    out.push(body);
  }
  return out;
}

/** PDF string bytes -> text (UTF-16BE with BOM, else PDFDocEncoding read as latin1). */
function decodeString(bytes: number[]): string {
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let s = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) s += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    return s;
  }
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b); // no spread: a huge string must not overflow the stack
  return s;
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);

/** Text shown by the text operators of one content stream. */
function contentText(c: Buffer): string {
  const parts: string[] = [];
  let strings: string[] = []; // operands since the last operator
  let inArray = false;
  let i = 0;
  const n = c.length;
  while (i < n) {
    const ch = c[i]!;
    if (WS.has(ch)) { i++; continue; }
    if (ch === 0x25) { while (i < n && c[i] !== 0x0a && c[i] !== 0x0d) i++; continue; } // comment
    if (ch === 0x28) { // literal string
      const bytes: number[] = [];
      let depth = 1;
      i++;
      while (i < n && depth > 0) {
        const b = c[i]!;
        if (b === 0x5c) {
          const e = c[i + 1];
          i += 2;
          if (e === undefined) break;
          const map: Record<number, number> = { 0x6e: 10, 0x72: 13, 0x74: 9, 0x62: 8, 0x66: 12 };
          if (map[e] !== undefined) bytes.push(map[e]!);
          else if (e >= 0x30 && e <= 0x37) {
            let o = e - 0x30;
            for (let k = 0; k < 2 && c[i]! >= 0x30 && c[i]! <= 0x37; k++) o = o * 8 + (c[i++]! - 0x30);
            bytes.push(o & 0xff);
          } else if (e === 0x0d || e === 0x0a) { if (e === 0x0d && c[i] === 0x0a) i++; }
          else bytes.push(e);
          continue;
        }
        if (b === 0x28) depth++;
        if (b === 0x29 && --depth === 0) { i++; break; }
        bytes.push(b);
        i++;
      }
      strings.push(decodeString(bytes));
      continue;
    }
    if (ch === 0x3c && c[i + 1] !== 0x3c) { // hex string
      const close = c.indexOf(0x3e, i);
      const hex = c.subarray(i + 1, close < 0 ? n : close).toString("latin1").replace(/[^0-9a-fA-F]/g, "");
      const bytes: number[] = [];
      for (let k = 0; k < hex.length; k += 2) bytes.push(parseInt(hex.slice(k, k + 2).padEnd(2, "0"), 16));
      strings.push(decodeString(bytes));
      i = close < 0 ? n : close + 1;
      continue;
    }
    if (ch === 0x5b) { inArray = true; strings = []; i++; continue; }
    if (ch === 0x5d) { inArray = false; i++; continue; }
    // a number, name, dict bracket or operator
    let j = i + 1;
    while (j < n && !WS.has(c[j]!) && !DELIM.has(c[j]!)) j++;
    if (ch === 0x3c || ch === 0x3e) j = i + 2; // << or >>
    const tok = c.subarray(i, j).toString("latin1");
    i = j;
    if (ch === 0x2f || /^[-+.\d]/.test(tok)) {
      // shortcut: TJ spacing — a kerning number below -200 reads as a space between words
      if (inArray && Number(tok) < -200) strings.push(" ");
      continue;
    }
    if (inArray) continue;
    if (tok === "Tj" || tok === "TJ" || tok === "'" || tok === '"') parts.push(strings.join(""));
    else if (tok === "Td" || tok === "TD" || tok === "T*" || tok === "Tm" || tok === "ET" || tok === "BT") parts.push("\n");
    strings = [];
  }
  return parts.join("");
}

/**
 * The text of a PDF's text layer, whitespace collapsed per line, or null when it has none we can read
 * (a scan, an image-only PDF, a font with its own encoding).
 */
export function extractPdfText(pdf: Buffer): string | null {
  if (!isPdf(pdf)) return null;
  let text = "";
  for (const body of streamBodies(pdf)) {
    text += contentText(body) + "\n";
    if (text.length > MAX_TEXT) break;
  }
  // keep printable text only; glyph ids of unknown fonts become noise and are dropped here
  const clean = text.slice(0, MAX_TEXT).replace(/[^\n\x20-\x7e\u00a0-\u024f]/g, " ")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return (clean.match(/[A-Za-z0-9]/g)?.length ?? 0) >= 10 ? clean : null;
}
