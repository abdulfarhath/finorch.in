/**
 * Loop over a list: reads an owner-uploaded CSV or XLSX into headers + rows, and writes a result CSV.
 * Pure code: no database, no network, no logging. Cell values are private (R2): they are never sent to an AI and
 * never put in a log or an error message. Errors name a row and column NUMBER only, never the cell text.
 *
 * XLSX is a ZIP of XML parts. There is no new dependency: a small ZIP reader (node:zlib inflateRaw) and plain text
 * scanning of the few XML parts we need. First worksheet only.
 */
import { inflateRawSync } from "node:zlib";

export const SHEET_MAX_ROWS = 1000; // data rows after the header row
export const SHEET_MAX_COLS = 50;
export const CELL_MAX = 4096;
const ZIP_MAX_BYTES = 30 * 1024 * 1024; // all parts together, declared and produced
const ZIP_MAX_ENTRIES = 2000;
export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The message is plain short words for the owner and never holds cell text. */
export class SheetError extends Error {}

export type Sheet = { headers: string[]; rows: string[][] };

/** A source row: its number in the file (1-based) and its cells. */
type Raw = { n: number; cells: string[] };

// ---------- shared shaping (both formats) ----------

function shape(raw: Raw[]): Sheet {
  const kept: Raw[] = [];
  for (const r of raw) {
    const cells = r.cells.map((c) => c.trim());
    cells.forEach((c, i) => {
      if (c.length > CELL_MAX) throw new SheetError(`The cell in row ${r.n}, column ${i + 1} is longer than ${CELL_MAX} characters.`);
    });
    if (cells.some((c) => c !== "")) kept.push({ n: r.n, cells });
  }
  if (kept.length === 0) throw new SheetError("The sheet is empty.");
  // Width = up to the last column that has any text in any row (empty trailing columns fall away).
  let width = 0;
  for (const r of kept) for (let i = r.cells.length - 1; i >= width; i--) if (r.cells[i] !== "") width = i + 1;
  if (width > SHEET_MAX_COLS) throw new SheetError(`The sheet has more than ${SHEET_MAX_COLS} columns.`);
  const fit = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? "");
  const [head, ...data] = kept;
  if (data.length === 0) throw new SheetError("The sheet has no rows under the headers.");
  if (data.length > SHEET_MAX_ROWS) throw new SheetError(`The sheet has more than ${SHEET_MAX_ROWS} rows.`);
  return { headers: fit(head!.cells), rows: data.map((r) => fit(r.cells)) };
}

// ---------- CSV ----------

/** The separator comes from the first line outside quotes: comma, else semicolon, else tab, else comma. */
function pickSeparator(t: string): string {
  let q = false, semi = false, tab = false;
  for (const ch of t) {
    if (ch === '"') q = !q;
    else if (q) continue;
    else if (ch === "\n" || ch === "\r") break;
    else if (ch === ",") return ",";
    else if (ch === ";") semi = true;
    else if (ch === "\t") tab = true;
  }
  return semi ? ";" : tab ? "\t" : ",";
}

export function parseCsv(text: string): Sheet {
  const t = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const sep = pickSeparator(t);
  const out: Raw[] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  let started = false; // the current field has begun (so a quoted empty field still counts)
  const endField = () => { row.push(field); field = ""; started = false; };
  const endRow = () => { endField(); out.push({ n: out.length + 1, cells: row }); row = []; };
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (q) {
      if (ch === '"') {
        if (t[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += ch;
    } else if (ch === '"' && field === "" ) { q = true; started = true; }
    else if (ch === sep) endField();
    else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      endRow();
    } else { field += ch; started = true; }
  }
  if (started || field !== "" || row.length > 0) endRow();
  return shape(out);
}

// ---------- XLSX: ZIP reader ----------

function zipFail(): never { throw new SheetError("This is not a valid XLSX file."); }

type ZipEntry = { name: string; method: number; csize: number; usize: number; offset: number };

function readZipDirectory(b: Buffer): ZipEntry[] {
  if (b.length < 22 || b.readUInt32LE(0) !== 0x04034b50) return zipFail();
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return zipFail();
  if (eocd >= 20 && b.readUInt32LE(eocd - 20) === 0x07064b50) throw new SheetError("This XLSX file is not supported (ZIP64).");
  const count = b.readUInt16LE(eocd + 10);
  const cdSize = b.readUInt32LE(eocd + 12);
  const cdOff = b.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new SheetError("This XLSX file is not supported (ZIP64).");
  if (count > ZIP_MAX_ENTRIES) throw new SheetError("This XLSX file has too many parts.");
  if (cdOff + cdSize > eocd) return zipFail();
  const out: ZipEntry[] = [];
  let p = cdOff, total = 0;
  for (let k = 0; k < count; k++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) return zipFail();
    const flags = b.readUInt16LE(p + 8), method = b.readUInt16LE(p + 10);
    const csize = b.readUInt32LE(p + 20), usize = b.readUInt32LE(p + 24);
    const nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32);
    const offset = b.readUInt32LE(p + 42);
    if (p + 46 + nl > b.length) return zipFail();
    if (flags & 1) throw new SheetError("This XLSX file is protected. Save it without a password.");
    if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) throw new SheetError("This XLSX file is not supported (ZIP64).");
    if (method !== 0 && method !== 8) zipFail();
    total += usize;
    if (total > ZIP_MAX_BYTES) throw new SheetError("This XLSX file is too large when opened.");
    out.push({ name: b.toString("utf8", p + 46, p + 46 + nl), method, csize, usize, offset });
    p += 46 + nl + xl + cl;
  }
  return out;
}

function readZipEntry(b: Buffer, e: ZipEntry): string {
  if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== 0x04034b50) return zipFail();
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  if (start + e.csize > b.length) return zipFail();
  const data = b.subarray(start, start + e.csize);
  if (e.method === 0) {
    if (e.csize !== e.usize) return zipFail();
    return data.toString("utf8");
  }
  let raw: Buffer;
  try {
    raw = inflateRawSync(data, { maxOutputLength: Math.max(1, e.usize) });
  } catch {
    throw new SheetError("This XLSX file could not be opened.");
  }
  if (raw.length !== e.usize) return zipFail();
  return raw.toString("utf8");
}

// ---------- XLSX: XML text scanning ----------

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, g: string) => {
    if (g[0] !== "#") return ENT[g.toLowerCase()] ?? m;
    const n = g[1] === "x" || g[1] === "X" ? parseInt(g.slice(2), 16) : parseInt(g.slice(1), 10);
    try { return String.fromCodePoint(n); } catch { return ""; }
  });
}

function attr(tag: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? unescapeXml(m[1] ?? m[2] ?? "") : undefined;
}

/** The most a workbook.xml or its .rels may hold (a real one is a few KB). */
const PART_MAX = 1024 * 1024;

const TAG_END = new Set([">", "/", " ", "\t", "\n", "\r"]);

/**
 * Each `<tag …>body</tag>` or `<tag …/>` of a fragment, in order: [attributes, body]. A walk by indexOf, so it is LINEAR in the
 * text (review M2: a lazy regex over many unclosed tags is quadratic, a CPU freeze from one small upload); an unclosed tag ends
 * the walk. Elements of the same name do not nest in the parts read here (row, c, v, si, t, rPh).
 */
export function* elements(xml: string, tag: string): Generator<[string, string, boolean]> {
  const open = `<${tag}`, close = `</${tag}>`;
  let i = 0;
  for (;;) {
    const s = xml.indexOf(open, i);
    if (s < 0) return;
    if (!TAG_END.has(xml[s + open.length] ?? "")) { i = s + open.length; continue; }
    const gt = xml.indexOf(">", s);
    if (gt < 0) return;
    const head = xml.slice(s + open.length, gt);
    if (head.endsWith("/")) { yield [head.slice(0, -1), "", true]; i = gt + 1; continue; }
    const e = xml.indexOf(close, gt + 1);
    if (e < 0) return;
    yield [head, xml.slice(gt + 1, e), false];
    i = e + close.length;
  }
}

/** The fragment without its `<rPh>` elements (phonetic hints), linear. */
function withoutPhonetic(xml: string): string {
  if (!xml.includes("<rPh")) return xml;
  let out = "", i = 0;
  for (;;) {
    const s = xml.indexOf("<rPh", i);
    if (s < 0) return out + xml.slice(i);
    const e = xml.indexOf("</rPh>", s);
    if (e < 0) return out + xml.slice(i, s);
    out += xml.slice(i, s);
    i = e + 6;
  }
}

/** Text of all <t> elements in a fragment (rich runs are joined; phonetic hints are skipped). */
function textOf(xml: string): string {
  let s = "";
  for (const [, body] of elements(withoutPhonetic(xml), "t")) s += unescapeXml(body);
  return s;
}

function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function resolvePart(target: string): string {
  const parts: string[] = [];
  for (const seg of (target.startsWith("/") ? target.slice(1) : `xl/${target}`).split("/")) {
    if (seg === "..") parts.pop();
    else if (seg && seg !== ".") parts.push(seg);
  }
  return parts.join("/");
}

export function parseXlsx(bytes: Buffer): Sheet {
  const entries = readZipDirectory(bytes);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const read = (name: string): string | null => {
    const e = byName.get(name);
    return e ? readZipEntry(bytes, e) : null;
  };
  const wb = read("xl/workbook.xml");
  if (wb === null) throw new SheetError("This is not a valid XLSX file.");
  const rels = read("xl/_rels/workbook.xml.rels") ?? "";
  // Review 2 MED-1: the workbook and its rels are small; a huge one is refused, and both are read by the linear walker (no regex scan).
  if (wb.length > PART_MAX || rels.length > PART_MAX) throw new SheetError("This is not a valid XLSX file.");
  const sheetTag = elements(wb, "sheet").next().value?.[0];
  const rid = sheetTag !== undefined ? /\s[\w.-]+:id\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(` ${sheetTag}`) : null;
  const ridText = rid ? (rid[1] ?? rid[2]) : undefined;
  if (!ridText) throw new SheetError("The workbook has no sheet.");
  let target: string | undefined;
  for (const [head] of elements(rels, "Relationship")) if (attr(head, "Id") === ridText) target = attr(head, "Target");
  if (!target) throw new SheetError("The workbook has no sheet.");
  const sheetXml = read(resolvePart(target));
  if (sheetXml === null) throw new SheetError("The workbook has no sheet.");

  const shared: string[] = [];
  const ss = read("xl/sharedStrings.xml");
  if (ss) for (const [, body] of elements(ss, "si")) shared.push(textOf(body));

  const rows: Raw[] = [];
  let prevRow = 0;
  for (const [rowHead, rowBody] of elements(sheetXml, "row")) {
    const rn = Number(attr(rowHead, "r")) || prevRow + 1;
    prevRow = rn;
    const cells: string[] = [];
    let prevCol = -1;
    for (const [head, body] of elements(rowBody, "c")) {
      const ref = /^([A-Za-z]+)\d*$/.exec(attr(head, "r") ?? "");
      const col = ref ? colIndex(ref[1]!) : prevCol + 1;
      prevCol = col;
      const vEl = elements(body, "v").next().value;
      const v = vEl && !vEl[2] && vEl[1].trim() !== "" ? vEl[1] : undefined; // <v/> or an empty <v></v>: no value (never shared string 0)
      const t = attr(head, "t") ?? "n";
      let val: string;
      if (t === "inlineStr") val = textOf(body);
      else if (v === undefined) val = "";
      else if (t === "s") val = shared[Number(unescapeXml(v).trim())] ?? "";
      else if (t === "b") val = unescapeXml(v).trim() === "1" ? "TRUE" : "FALSE";
      else val = unescapeXml(v); // n, str, e: the stored text as is
      if (val.trim() === "") continue;
      if (col < 0 || col >= SHEET_MAX_COLS) throw new SheetError(`The sheet has more than ${SHEET_MAX_COLS} columns.`);
      while (cells.length <= col) cells.push("");
      cells[col] = val;
    }
    rows.push({ n: rn, cells });
  }
  rows.sort((a, b) => a.n - b.n);
  // shortcut: numbers and dates keep the text Excel stored (a date is its serial number, e.g. 45292) — upgrade: read styles.xml number formats and write dates as text.
  return shape(rows);
}

export function parseSheet(bytes: Buffer, mime: string): Sheet {
  const m = mime.toLowerCase().split(";")[0]!.trim();
  if (m === "text/csv") return parseCsv(bytes.toString("utf8"));
  if (m === XLSX_MIME) return parseXlsx(bytes);
  throw new SheetError("Only CSV or XLSX files can be used as a list.");
}

// ---------- CSV out ----------

/** One CSV field. A value that a spreadsheet could run as a formula gets a leading apostrophe. */
export function csvCell(v: string): string {
  const s = /^\s*[=+\-@]/.test(v) || /^[\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

/** BOM + CRLF lines; every row is made as wide as the headers. */
export function toCsv(headers: string[], rows: string[][]): string {
  const line = (r: string[]) => headers.map((_, i) => csvCell(r[i] ?? "")).join(",");
  return "﻿" + [line(headers), ...rows.map(line)].join("\r\n") + "\r\n";
}
