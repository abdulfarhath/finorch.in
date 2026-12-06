// C3a TallyPrime (D-157): read-only requests to Tally's own HTTP server on this computer, and the CSV the app page
// uploads into the work session's files. Request format: Tally XML integration (help.tallysolutions.com/xml-integration):
// an <ENVELOPE> with TALLYREQUEST Export and an inline TDL collection. Our own templates; no third-party code.
//
// Safety:
// - WHITELIST: only the three bodies `tallyXml` builds (companies, ledgers, day book) are ever sent. `postTally`
//   checks the exact body again before the fetch, so an import / create request (TALLYMESSAGE, Import, ACTION) is
//   never sent, whatever calls it. Tally can create vouchers over XML: FINORCH never asks it to.
// - R2/R3: the result holds real names and money values. It goes into a CSV for the user's own app page (then the
//   session's files); the AI and the chat learn only the file name, the row count and the column names.
// - Timeout, size cap, plain errors (`TallyError`, words in TALLY_TERMS).
import { type TallyError, type TallyExport, type TallyFile, type TallyKind, TALLY_CSV_MAX, tallyFileName } from "@orchesh/shared";

/** Tally's HTTP server (F1 Help > Settings > Connectivity). 127.0.0.1, not localhost: Tally listens on IPv4. */
export const TALLY_URL = "http://127.0.0.1:9000/";
export const TALLY_TIMEOUT_MS = 20_000;
/** Largest answer read from Tally (XML is about 3 to 5 times the CSV). */
export const TALLY_MAX_BYTES = 30 * 1024 * 1024;

const ymd = (d: string) => d.replaceAll("-", "");
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function envelope(id: string, type: string, fetch: string, vars = ""): string {
  return (
    `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER>` +
    `<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>${vars}</STATICVARIABLES>` +
    `<TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH></COLLECTION></TDLMESSAGE></TDL>` +
    `</DESC></BODY></ENVELOPE>`
  );
}

/** The ONLY request bodies FINORCH sends to Tally. Every one is an Export of a collection (read only). */
export function tallyXml(kind: TallyKind, from?: string, to?: string): string {
  if (kind === "companies") return envelope("FinorchCompanies", "Company", "NAME");
  if (kind === "ledgers") return envelope("FinorchLedgers", "Ledger", "NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE");
  if (kind === "daybook" && from && to && DAY.test(from) && DAY.test(to))
    return envelope("FinorchDayBook", "Voucher", "DATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME,AMOUNT,NARRATION",
      `<SVFROMDATE>${ymd(from)}</SVFROMDATE><SVTODATE>${ymd(to)}</SVTODATE>`);
  throw new Error("not a whitelisted Tally request");
}

/** True only for a body `tallyXml` builds (exact text), never for an import, a create or any other request. */
export function isWhitelisted(body: string): boolean {
  if (/TALLYMESSAGE|<TALLYREQUEST>\s*Import|IMPORTDATA|ACTION\s*=|\bAlter\b|\bDelete\b/i.test(body)) return false;
  if (body === tallyXml("companies") || body === tallyXml("ledgers")) return true;
  const d = /<SVFROMDATE>(\d{4})(\d{2})(\d{2})<\/SVFROMDATE><SVTODATE>(\d{4})(\d{2})(\d{2})<\/SVTODATE>/.exec(body);
  return !!d && body === tallyXml("daybook", `${d[1]}-${d[2]}-${d[3]}`, `${d[4]}-${d[5]}-${d[6]}`);
}

export type TallyFetch = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;
type Got<T> = { ok: true } & T | { ok: false; error: TallyError };

/** Reads at most `max` bytes; null when the answer is larger. UTF-16 (BOM FF FE) or UTF-8. */
async function readCapped(res: Response, max: number): Promise<string | null> {
  if (Number(res.headers.get("content-length") ?? 0) > max) return null;
  const reader = res.body?.getReader();
  if (!reader) return "";
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  const utf16 = all[0] === 0xff && all[1] === 0xfe;
  return new TextDecoder(utf16 ? "utf-16le" : "utf-8").decode(all);
}

/** POST one whitelisted body to Tally. A body that is not on the whitelist is refused before any network use. */
export async function postTally(body: string, f: TallyFetch, o: { timeoutMs?: number; maxBytes?: number } = {}): Promise<Got<{ xml: string }>> {
  if (!isWhitelisted(body)) throw new Error("refused: not a whitelisted read request");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), o.timeoutMs ?? TALLY_TIMEOUT_MS);
  try {
    const res = await f(TALLY_URL, { method: "POST", headers: { "content-type": "text/xml; charset=utf-8" }, body, signal: ctl.signal });
    if (!res.ok) return { ok: false, error: "bad_reply" };
    const xml = await readCapped(res, o.maxBytes ?? TALLY_MAX_BYTES);
    return xml === null ? { ok: false, error: "too_big" } : { ok: true, xml };
  } catch {
    return { ok: false, error: ctl.signal.aborted ? "timeout" : "not_reachable" };
  } finally {
    clearTimeout(timer);
  }
}

// ── XML answer -> rows (no DOMParser in a service worker: a small reader of Tally's flat collection XML) ───────

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
/** XML entities decoded, control characters (Tally writes &#4;) dropped, spaces trimmed. */
export function xmlText(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// shortcut: a regex reader of Tally's flat collection XML (same-name nesting, comments and processing instructions not handled) — upgrade: a small streaming XML parser (or Tally's JSON from Release 7.0) once real Tally answers are on file
/** Each `<TAG ...>...</TAG>` block (attributes, inner XML); nested `*.LIST` blocks taken out of the inner XML. */
function blocks(xml: string, tag: string): { attrs: string; inner: string }[] {
  const out: { attrs: string; inner: string }[] = [];
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  for (const m of xml.matchAll(re)) out.push({ attrs: m[1] ?? "", inner: m[2].replace(/<([A-Z0-9.]+\.LIST)\b[^>]*>[\s\S]*?<\/\1>/g, "") });
  return out;
}
const child = (inner: string, tag: string) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(inner);
  return m ? xmlText(m[1]) : "";
};
const attr = (attrs: string, name: string) => {
  const m = new RegExp(`\\b${name}="([^"]*)"`).exec(attrs);
  return m ? xmlText(m[1]) : "";
};
/** Tally date `20240401` -> `2024-04-01`. */
const isoDay = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s);

export const TALLY_COLUMNS: Record<TallyKind, readonly string[]> = {
  companies: ["name"],
  ledgers: ["name", "group", "opening_balance", "closing_balance"],
  daybook: ["date", "voucher_type", "voucher_number", "party", "amount", "narration"],
};

export type TallyTable = { columns: readonly string[]; rows: string[][] };

/** Tally's answer as rows. An answer that is not a Tally envelope, or that says LINEERROR, is an error. */
export function parseTally(kind: TallyKind, xml: string): Got<{ table: TallyTable }> {
  if (/<LINEERROR>|Unknown Request/i.test(xml)) return { ok: false, error: "tally_error" };
  if (!/<ENVELOPE[\s>]/i.test(xml)) return { ok: false, error: "bad_reply" };
  let rows: string[][];
  if (kind === "companies") rows = blocks(xml, "COMPANY").map((b) => [child(b.inner, "NAME") || attr(b.attrs, "NAME")]);
  else if (kind === "ledgers")
    rows = blocks(xml, "LEDGER").map((b) => [
      child(b.inner, "NAME") || attr(b.attrs, "NAME"), child(b.inner, "PARENT"), child(b.inner, "OPENINGBALANCE"), child(b.inner, "CLOSINGBALANCE"),
    ]);
  else
    rows = blocks(xml, "VOUCHER").map((b) => [
      isoDay(child(b.inner, "DATE")), child(b.inner, "VOUCHERTYPENAME") || attr(b.attrs, "VCHTYPE"), child(b.inner, "VOUCHERNUMBER"),
      child(b.inner, "PARTYLEDGERNAME"), child(b.inner, "AMOUNT"), child(b.inner, "NARRATION"),
    ]);
  return { ok: true, table: { columns: TALLY_COLUMNS[kind], rows: rows.filter((r) => r.some(Boolean)) } };
}

// ── CSV ──────────────────────────────────────────────────────────────────────────────────────────────────────

const NUMBER = /^-?\d+(\.\d+)?$/;
/**
 * One CSV cell (RFC 4180). A text cell that starts with = + - @ (or a tab / CR) gets a leading ' so a spreadsheet
 * does not run it as a formula; a plain number such as -1200.00 stays a number.
 */
export function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) && !NUMBER.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** UTF-8 BOM (Excel reads Indian names right), header row, CRLF line ends. */
export const toCsv = (t: TallyTable): string => `\uFEFF${[t.columns, ...t.rows].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

/** `tally-ledgers-2026-12-06.csv`, `tally-daybook-2026-04-01-2026-04-30.csv`. */
export function tallyCsvName(req: Pick<TallyExport, "kind" | "from" | "to">, today: string): string {
  return req.kind === "daybook" ? `tally-daybook-${req.from}-${req.to}.csv` : `tally-${req.kind}-${today}.csv`;
}

// ── the two frames ───────────────────────────────────────────────────────────────────────────────────────────

/** `tally_test`: Tally answers and at least one company is open. Returns the count only, never a name. */
export async function tallyTest(f: TallyFetch, o?: { timeoutMs?: number }): Promise<Got<{ companies: number }>> {
  const r = await postTally(tallyXml("companies"), f, o);
  if (!r.ok) return r;
  const p = parseTally("companies", r.xml);
  if (!p.ok) return p;
  const n = p.table.rows.length;
  return n === 0 ? { ok: false, error: "no_company" } : { ok: true, companies: Math.min(n, 1000) };
}

/** `tally_export`: one read as a CSV file for the app page to upload. The caller checked the frame (zTallyExport). */
export async function tallyExport(req: TallyExport, f: TallyFetch, today: string, o?: { timeoutMs?: number; maxBytes?: number; maxCsvBytes?: number }): Promise<Got<{ file: TallyFile }>> {
  const r = await postTally(tallyXml(req.kind, req.from, req.to), f, o);
  if (!r.ok) return r;
  const p = parseTally(req.kind, r.xml);
  if (!p.ok) return p;
  const csv = toCsv(p.table);
  // Bytes, not characters: the upload route caps the UTF-8 bytes at 10 MB (a Devanagari name is 3 bytes a letter).
  if (new TextEncoder().encode(csv).byteLength > (o?.maxCsvBytes ?? TALLY_CSV_MAX)) return { ok: false, error: "too_big" };
  return {
    ok: true,
    file: { name: tallyFileName(req.kind), file_name: tallyCsvName(req, today), csv, rows: p.table.rows.length, columns: [...p.table.columns] },
  };
}
