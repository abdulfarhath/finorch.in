// Feature #7 (D-ext1): the page reader for DATA EXTRACTION. Pure TS over the structural `DomLike` type, so it runs in the
// content script on the live DOM (and in tests on jsdom or fake nodes).
//
//   scanStructure -> PageStructure : headers, captions, row counts, per-column SHAPE counts and the page's controls.
//                    Never one cell value (R3); the AI sees only this.
//   readSource    -> ReadResult    : the cell values of the source an ExtractionMap names. Code only (R2).
//   findNext      -> the enabled next-page control of the map (never a gate control).
//
// No word lists: tables are found by tag / ARIA role, headers are matched by exact normalized text, shapes are
// structural character classes (digits, separators, letter+digit mix), never header or month words.
//
// Documented limits (upgrade by need):
//  - rowspan: a cell with rowspan > 1 repeats its text in the next rows of the same column position (minimal);
//    colspan: a header cell with colspan k maps to the first of its k columns; a data cell fills k positions.
//  - a cell that holds an input / textarea / select / contenteditable / ARIA textbox reads as "" (R2: a typed value is
//    never read; the cell is simply empty).
//  - list: ul / ol / role=list with >= 2 items. Items with dt/dd pairs, or with children that carry a label (aria-label
//    with text, or a <label> followed by its sibling), give columns by label; items with only free text give one column
//    "#1". Nested lists are their own sources.
//  - the gate check of a next control looks at the control's own labels and whether it wraps a heading, image or list
//    item (gateOfFacts). It does not look at the form around it.
import {
  EXTRACT_LIMITS,
  type ColShape,
  type ControlInfo,
  type ExtractionMap,
  type ExtractKind,
  type PageStructure,
  type ReadResult,
  type SourceInfo,
} from "@orchesh/shared";
import { fnv64, looksLikeValue } from "./core.ts";
import { VALUE_ROLES, VALUE_TAGS, roleAttr, type DomLike } from "./dom.ts";
import { gateOfFacts } from "./gates.ts";

const ELEMENT = 1;
const TEXT = 3;
const SKIP_TAGS = new Set(["script", "style", "noscript", "template"]);
const HEADINGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);
const TABLE_ROLES = new Set(["table", "grid", "treegrid"]);
const CELL_ROLES = new Set(["cell", "gridcell", "rowheader", "columnheader"]);
const MIN_LIST_ITEMS = 2;
const ATTR_DEPTH = 12;

export interface TableOpts {
  /** Same contract as `fromDom`: true = not rendered (subtree skipped), "self" = this element's own text is not shown. */
  isHidden?: (n: DomLike) => boolean | "self";
}
export interface ScanOpts extends TableOpts {
  url_path?: string;
}
export interface ReadOpts extends TableOpts {
  /** Rows kept per page (default EXTRACT_LIMITS.rowsPerPage). */
  maxRows?: number;
}

const tagOf = (n: DomLike) => (n.tagName ?? "").toLowerCase();
const attr = (n: DomLike, a: string) => n.getAttribute?.(a) ?? null;
const squash = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim();
/** Header / label comparison: lowercase, squashed spaces, exact equality afterwards. No synonyms. */
export const normLabel = (s: string) => squash(s).toLowerCase();
const clipTo = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const isEl = (n: DomLike) => n.nodeType === ELEMENT;
const kidsOf = (n: DomLike): DomLike[] => [...Array.from(n.childNodes), ...Array.from(n.shadowRoot?.childNodes ?? [])];
const elKids = (n: DomLike) => kidsOf(n).filter(isEl);

const editable = (n: DomLike) => { const c = attr(n, "contenteditable"); return c !== null && c.toLowerCase() !== "false"; };

function makeReader(opts: TableOpts) {
  /** 0 = shown, 1 = skip the subtree, 2 = self not shown (children may be). */
  const hid = (n: DomLike): 0 | 1 | 2 => {
    if (!isEl(n)) return 0;
    if (attr(n, "hidden") !== null || attr(n, "aria-hidden") === "true") return 1;
    const h = opts.isHidden?.(n);
    return h === true ? 1 : h === "self" ? 2 : 0;
  };
  /** Static text of a node: never a field value, never hidden text, never script / style. */
  const text = (n: DomLike): string => {
    if (n.nodeType === TEXT) return n.nodeValue ?? "";
    if (!isEl(n)) return "";
    const tag = tagOf(n);
    if (SKIP_TAGS.has(tag) || VALUE_TAGS.has(tag) || n.isContentEditable || editable(n) || VALUE_ROLES.has(roleAttr(n))) return "";
    const h = hid(n);
    if (h === 1) return "";
    return kidsOf(n).map((c) => (h === 2 && c.nodeType === TEXT ? "" : text(c))).join(" ");
  };
  const sq = (n: DomLike) => squash(text(n));
  /** Text of an element named by aria-labelledby (static text only). */
  const byRef = (n: DomLike): string => {
    const ids = (attr(n, "aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    return squash(ids.map((id) => { const t = n.ownerDocument?.getElementById(id); return t ? text(t) : ""; }).join(" "));
  };
  return { hid, text, sq, byRef };
}
type Reader = ReturnType<typeof makeReader>;

// ---------- shapes ----------

const CURRENCY_ETC = /[\p{Sc},\s()%+\-−]/gu;
/** Parses as a number after removing currency marks, separators, spaces, brackets, percent and sign. */
export function isNumeric(v: string): boolean {
  const s = v.replace(CURRENCY_ETC, "");
  return /\d/.test(s) && /^(\d+(\.\d*)?|\.\d+)$/.test(s);
}
const DATE_SHAPES = [
  /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$/,
  /^\d{4}[/.-]\d{1,2}[/.-]\d{1,2}$/,
  /^\d{1,2}[ -][A-Za-z]{3,9}[ ,-]*\d{2,4}$/,
];
const TIME_TAIL = /(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)$/;
/** Looks like a date by shape (digits and separators; a 3+ letter month token is detected structurally, not by name). */
export function isDateShape(v: string): boolean {
  const s = v.trim().replace(TIME_TAIL, "");
  return DATE_SHAPES.some((re) => re.test(s));
}
/** Letters and digits mixed, no spaces. */
export const isIdShape = (v: string) => /^(?=.*\p{L})(?=.*\d)\S+$/u.test(v);

function shapeOf(rows: readonly (readonly string[])[], col: number): ColShape {
  const s: ColShape = { n: rows.length, empty: 0, num: 0, date: 0, id: 0, len: [0, 0] };
  let min = Infinity;
  let max = 0;
  for (const r of rows) {
    const v = r[col] ?? "";
    if (v === "") s.empty++;
    else {
      if (isNumeric(v)) s.num++;
      if (isDateShape(v)) s.date++;
      if (isIdShape(v)) s.id++;
    }
    min = Math.min(min, v.length);
    max = Math.max(max, v.length);
  }
  s.len = [min === Infinity ? 0 : min, max];
  return s;
}

// ---------- sources ----------

interface Raw {
  kind: ExtractKind;
  index: number;
  caption?: string;
  /** Display headers (value-like or empty ones replaced by `#<i+1>`). */
  headers: string[];
  /** One array per data row, indexed like `headers`. */
  rows: string[][];
  /** Data rows seen, also past `maxRows`. */
  rowCount: number;
  cut: boolean;
}

const displayHeader = (raw: string, i: number): string => {
  const t = clipTo(squash(raw), EXTRACT_LIMITS.label);
  return t === "" || looksLikeValue(t) ? `#${i + 1}` : t;
};

const cellRole = (c: DomLike) => roleAttr(c);
const isCellEl = (c: DomLike) => {
  const t = tagOf(c);
  return t === "td" || t === "th" || CELL_ROLES.has(cellRole(c));
};
const isRowEl = (n: DomLike) => tagOf(n) === "tr" || roleAttr(n) === "row";
const isTableEl = (n: DomLike) => tagOf(n) === "table" || TABLE_ROLES.has(roleAttr(n));
const isHeaderCell = (c: DomLike) => {
  const r = cellRole(c);
  if (r === "columnheader") return true;
  if (r === "rowheader" || r === "cell" || r === "gridcell") return false;
  return tagOf(c) === "th" && attr(c, "scope") !== "row";
};
/** A row's label cell: th (any scope) or role=rowheader / columnheader. */
const isLabelCell = (c: DomLike) => tagOf(c) === "th" ? cellRole(c) === "" || cellRole(c) === "rowheader" || cellRole(c) === "columnheader" : cellRole(c) === "rowheader";
const span = (c: DomLike, a: "colspan" | "rowspan") => {
  const v = Number.parseInt(attr(c, a) ?? "1", 10);
  return Number.isFinite(v) && v > 1 ? Math.min(v, EXTRACT_LIMITS.cols) : 1;
};

/** Rows of a table element: tr / role=row below it, not inside a nested table. `thead` rows are flagged. */
function tableRows(table: DomLike, rd: Reader): { row: DomLike; head: boolean }[] {
  const out: { row: DomLike; head: boolean }[] = [];
  const walk = (n: DomLike, head: boolean) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1) continue;
      if (isRowEl(c)) out.push({ row: c, head });
      else if (isTableEl(c)) continue;
      else walk(c, head || tagOf(c) === "thead");
    }
  };
  walk(table, false);
  return out;
}
const cellsOf = (row: DomLike, rd: Reader) => {
  const out: DomLike[] = [];
  const walk = (n: DomLike) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1) continue;
      if (isCellEl(c)) out.push(c);
      else if (!isRowEl(c) && !isTableEl(c)) walk(c);
    }
  };
  walk(row);
  return out;
};

function captionOf(el: DomLike, rd: Reader, heading: string): string | undefined {
  let cap = "";
  for (const c of elKids(el)) if (tagOf(c) === "caption") { cap = rd.sq(c); break; }
  cap ||= squash(attr(el, "aria-label") ?? "") || rd.byRef(el) || heading;
  cap = clipTo(cap, EXTRACT_LIMITS.label);
  return cap && !looksLikeValue(cap) ? cap : undefined;
}

/** Table / grid -> Raw, or a fields source (2-column th/td rows), or undefined (no header, no rows). */
function readTable(el: DomLike, rd: Reader, maxRows: number): Omit<Raw, "index" | "caption"> | undefined {
  const rows = tableRows(el, rd);
  const info = rows.map((r) => ({ ...r, cells: cellsOf(r.row, rd) })).filter((r) => r.cells.length > 0);
  if (info.length === 0) return undefined;
  // fields: every row is exactly a label cell then a value cell
  if (info.every((r) => r.cells.length === 2 && isLabelCell(r.cells[0]!) && !isHeaderCell(r.cells[1]!) && !isLabelCell(r.cells[1]!) && !r.head)) {
    const headers = info.map((r, i) => displayHeader(rd.sq(r.cells[0]!), i));
    return { kind: "fields", headers, rows: [info.map((r) => clipTo(rd.sq(r.cells[1]!), EXTRACT_LIMITS.cell))], rowCount: 1, cut: false };
  }
  const isHeaderRow = (r: (typeof info)[number]) => r.head || r.cells.every(isHeaderCell);
  const firstData = info.findIndex((r) => !isHeaderRow(r));
  const headRows = info.slice(0, firstData < 0 ? info.length : firstData).filter(isHeaderRow);
  const head = headRows[headRows.length - 1];
  if (!head) return undefined;
  const headCols: { text: string; pos: number }[] = [];
  let pos = 0;
  for (const c of head.cells) {
    headCols.push({ text: rd.sq(c) || squash(attr(c, "aria-label") ?? "") || squash(attr(c, "title") ?? ""), pos });
    pos += span(c, "colspan");
  }
  const headers = headCols.slice(0, EXTRACT_LIMITS.cols).map((h, i) => displayHeader(h.text, i));
  const out: string[][] = [];
  let rowCount = 0;
  const carry = new Map<number, { text: string; left: number }>();
  for (const r of info.slice(firstData < 0 ? info.length : firstData)) {
    if (isHeaderRow(r)) continue;
    const byPos = new Map<number, string>();
    let p = 0;
    const put = (k: number, t: string) => { for (let j = 0; j < k; j++) byPos.set(p + j, t); };
    for (const c of r.cells) {
      for (let g = carry.get(p); g && g.left > 0; g = carry.get(p)) { byPos.set(p, g.text); g.left--; p++; }
      const t = clipTo(rd.sq(c), EXTRACT_LIMITS.cell);
      const cs = span(c, "colspan");
      put(cs, t);
      const rs = span(c, "rowspan");
      if (rs > 1) for (let j = 0; j < cs; j++) carry.set(p + j, { text: t, left: rs - 1 });
      p += cs;
    }
    for (let g = carry.get(p); g && g.left > 0; g = carry.get(p)) { byPos.set(p, g.text); g.left--; p++; }
    rowCount++;
    if (out.length < maxRows) out.push(headCols.slice(0, headers.length).map((h) => byPos.get(h.pos) ?? ""));
  }
  return { kind: "table", headers, rows: out, rowCount, cut: rowCount > out.length };
}

/** dl: dt -> dd. Several dd after one dt are joined by a space. */
function readDl(el: DomLike, rd: Reader): Omit<Raw, "index" | "caption"> | undefined {
  const pairs: { label: string; value: string }[] = [];
  const walk = (n: DomLike) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1 || tagOf(c) === "dl") continue;
      const t = tagOf(c);
      if (t === "dt") pairs.push({ label: rd.sq(c), value: "" });
      else if (t === "dd") { const p = pairs[pairs.length - 1]; if (p) p.value = squash(`${p.value} ${rd.sq(c)}`); }
      else walk(c);
    }
  };
  walk(el);
  if (pairs.length === 0) return undefined;
  return {
    kind: "fields",
    headers: pairs.map((p, i) => displayHeader(p.label, i)),
    rows: [pairs.map((p) => clipTo(p.value, EXTRACT_LIMITS.cell))],
    rowCount: 1,
    cut: false,
  };
}

/** Labelled values inside one list item: dt/dd pairs, elements with an aria-label and text, a <label> then its sibling. */
function itemPairs(item: DomLike, rd: Reader): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const walk = (n: DomLike, depth: number) => {
    if (depth > ATTR_DEPTH) return;
    const ks = kidsOf(n);
    for (let i = 0; i < ks.length; i++) {
      const c = ks[i]!;
      if (!isEl(c) || rd.hid(c) === 1) continue;
      const t = tagOf(c);
      if (t === "dt") {
        const dd = ks.slice(i + 1).find((k) => isEl(k) && tagOf(k) === "dd");
        out.push({ label: rd.sq(c), value: dd ? rd.sq(dd) : "" });
        continue;
      }
      if (t === "dd") continue;
      if (t === "label") {
        const next = ks.slice(i + 1).find(isEl);
        if (next) { out.push({ label: rd.sq(c), value: rd.sq(next) }); i = ks.indexOf(next); }
        continue;
      }
      const al = squash(attr(c, "aria-label") ?? "");
      const v = rd.sq(c);
      if (al && v && !VALUE_TAGS.has(t)) { out.push({ label: al, value: v }); continue; }
      walk(c, depth + 1);
    }
  };
  walk(item, 0);
  return out;
}

function readList(el: DomLike, rd: Reader, maxRows: number): Omit<Raw, "index" | "caption"> | undefined {
  const items: DomLike[] = [];
  const walk = (n: DomLike) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1) continue;
      if (tagOf(c) === "li" || roleAttr(c) === "listitem") items.push(c);
      else if (!isListEl(c) && !isTableEl(c)) walk(c);
    }
  };
  walk(el);
  if (items.length < MIN_LIST_ITEMS) return undefined;
  const labels: string[] = [];
  const parsed = items.map((it) => {
    const pairs = itemPairs(it, rd).filter((p) => squash(p.label) !== "");
    return pairs.length > 0 ? pairs : [{ label: "", value: rd.sq(it) }];
  });
  const rawHeaders: string[] = [];
  for (const ps of parsed) for (const p of ps) if (p.label !== "" && !labels.includes(p.label)) labels.push(p.label);
  if (labels.length === 0) rawHeaders.push("");
  else rawHeaders.push(...labels.slice(0, EXTRACT_LIMITS.cols));
  const headers = rawHeaders.map((h, i) => displayHeader(h, i));
  const rows: string[][] = [];
  for (const ps of parsed) {
    if (rows.length >= maxRows) break;
    rows.push(rawHeaders.map((h) => clipTo(ps.find((p) => p.label === h)?.value ?? "", EXTRACT_LIMITS.cell)));
  }
  return { kind: "list", headers, rows, rowCount: items.length, cut: items.length > rows.length };
}
const isListEl = (n: DomLike) => ["ul", "ol"].includes(tagOf(n)) || roleAttr(n) === "list";

/** Every source of the page in page order (internal: carries the cell texts). */
function collect(root: DomLike, opts: TableOpts, maxRows: number): Raw[] {
  const rd = makeReader(opts);
  const out: Raw[] = [];
  let heading = "";
  const visit = (n: DomLike) => {
    if (!isEl(n) || out.length >= EXTRACT_LIMITS.sources) return;
    const tag = tagOf(n);
    if (SKIP_TAGS.has(tag) || rd.hid(n) === 1) return;
    if (HEADINGS.has(tag) || roleAttr(n) === "heading") {
      const h = clipTo(rd.sq(n), EXTRACT_LIMITS.label);
      heading = looksLikeValue(h) ? "" : h;
    }
    const before = heading;
    let got: Omit<Raw, "index" | "caption"> | undefined;
    if (isTableEl(n)) got = readTable(n, rd, maxRows);
    else if (tag === "dl") got = readDl(n, rd);
    else if (isListEl(n)) got = readList(n, rd, maxRows);
    if (got && got.headers.length > 0) {
      const caption = captionOf(n, rd, before);
      out.push({ ...got, index: out.length, ...(caption ? { caption } : {}) });
    }
    for (const c of kidsOf(n)) visit(c);
  };
  visit(root);
  return out;
}

/** Structure of the page for the AI (R3): headers, captions, counts, shapes, controls. No cell value. */
export function scanStructure(root: DomLike, opts: ScanOpts = {}): PageStructure {
  const raws = collect(root, opts, Number.POSITIVE_INFINITY);
  const sources: SourceInfo[] = raws.map((r) => ({
    index: r.index,
    kind: r.kind,
    ...(r.caption ? { caption: r.caption } : {}),
    headers: r.headers,
    rows: r.rowCount,
    shapes: r.headers.map((_, i) => shapeOf(r.rows, i)),
  }));
  const controls = listControls(root, opts).map((c) => c.info);
  return { url_path: clipTo(opts.url_path ?? "", 500), sources, controls };
}

// ---------- finding the mapped source ----------

interface Locatable { kind: ExtractKind; index: number; caption?: string | undefined; headers: readonly string[] }

function matchCount(wanted: readonly string[], have: readonly string[]): number {
  const pool = have.map(normLabel);
  let n = 0;
  for (const w of wanted.map(normLabel)) {
    const i = pool.indexOf(w);
    if (i >= 0) { n++; pool[i] = "\u0000"; }
  }
  return n;
}

function pick<T extends Locatable>(items: readonly T[], map: ExtractionMap): T | undefined {
  const want = map.source.headers;
  const cap = map.source.caption === undefined ? undefined : normLabel(map.source.caption);
  const scored = items
    .filter((s) => s.kind === map.source.kind)
    .map((s) => ({ s, m: matchCount(want, s.headers) }))
    .filter((x) => x.m * 2 >= want.length && x.m > 0);
  if (scored.length === 0) return undefined;
  const best = Math.max(...scored.map((x) => x.m));
  const tied = scored.filter((x) => x.m === best).map((x) => x.s);
  const sameCap = cap === undefined ? [] : tied.filter((s) => s.caption !== undefined && normLabel(s.caption) === cap);
  const pool = sameCap.length > 0 ? sameCap : tied;
  return [...pool].sort((a, b) => Math.abs(a.index - map.source.index) - Math.abs(b.index - map.source.index) || a.index - b.index)[0];
}

/** The source of a scanned structure that the map names (most map headers match by exact normalized text), or undefined. */
export function findSource(sources: readonly SourceInfo[], map: ExtractionMap): SourceInfo | undefined {
  return pick(sources, map);
}

// ---------- controls ----------

interface Control { el: DomLike; info: ControlInfo; disabled: boolean }

const BUTTON_INPUTS = new Set(["submit", "button"]);
function controlOf(n: DomLike, rd: Reader): { role: "button" | "link"; labels: string[]; nested: boolean } | undefined {
  const tag = tagOf(n);
  const role = roleAttr(n);
  const type = (attr(n, "type") ?? "").toLowerCase();
  let r: "button" | "link" | undefined;
  if (role === "link" || (tag === "a" && attr(n, "href") !== null && role === "")) r = "link";
  else if (role === "button" || (role === "" && (tag === "button" || (tag === "input" && BUTTON_INPUTS.has(type))))) r = "button";
  if (!r) return undefined;
  const own = [rd.byRef(n), squash(attr(n, "aria-label") ?? ""), squash(attr(n, "title") ?? ""),
    tag === "input" ? squash(attr(n, "value") ?? "") : "", tag === "input" ? "" : rd.sq(n)];
  const labels = own.filter(Boolean);
  if (labels.length === 0 && tag !== "input") {
    const inner = innerLabel(n, 0);
    if (inner) labels.push(inner);
  }
  return { role: r, labels, nested: hasNested(n, 0) };
}
function innerLabel(n: DomLike, depth: number): string | undefined {
  if (depth > 4) return undefined;
  for (const c of elKids(n)) {
    const got = ["alt", "aria-label", "title"].map((a) => squash(attr(c, a) ?? "")).find(Boolean) ?? innerLabel(c, depth + 1);
    if (got) return got;
  }
  return undefined;
}
function hasNested(n: DomLike, depth: number): boolean {
  if (depth > 4) return false;
  return elKids(n).some((c) => HEADINGS.has(tagOf(c)) || ["img", "li", "svg"].includes(tagOf(c)) || hasNested(c, depth + 1));
}

function listControls(root: DomLike, opts: TableOpts): Control[] {
  const rd = makeReader(opts);
  const out: Control[] = [];
  const seen = new Set<string>();
  const visit = (n: DomLike) => {
    if (!isEl(n) || out.length >= EXTRACT_LIMITS.controls) return;
    if (SKIP_TAGS.has(tagOf(n)) || rd.hid(n) === 1) return;
    const c = controlOf(n, rd);
    if (c) {
      const label = clipTo(c.labels[0] ?? "", EXTRACT_LIMITS.label);
      if (label && !looksLikeValue(label)) {
        const disabled = attr(n, "disabled") !== null || n.disabled === true || attr(n, "aria-disabled") === "true";
        const key = `${c.role}|${normLabel(label)}|${disabled}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ el: n, disabled, info: { role: c.role, label, ...(disabled ? { disabled: true } : {}) } });
        }
      }
    }
    for (const k of kidsOf(n)) visit(k);
  };
  visit(root);
  return out;
}

/** True when the element is, or is guarded as, a gate control (payment, submit, OTP, ...): extract never clicks it. */
function gated(n: DomLike, opts: TableOpts): boolean {
  const rd = makeReader(opts);
  const c = controlOf(n, rd);
  if (!c) return true;
  return gateOfFacts({ tag: tagOf(n), type: attr(n, "type"), role: attr(n, "role"), labels: c.labels, nested: c.nested }) !== undefined;
}

interface NextHit { el: DomLike; disabled: boolean }
function locateNext(root: DomLike, map: ExtractionMap, opts: TableOpts): NextHit | undefined {
  const next = map.pagination?.next;
  if (!next) return undefined;
  const want = normLabel(next.label);
  const hits = listControls(root, opts)
    .filter((c) => c.info.role === next.role && normLabel(c.info.label) === want && !gated(c.el, opts));
  const live = hits.find((h) => !h.disabled) ?? hits[0];
  return live ? { el: live.el, disabled: live.disabled } : undefined;
}

/** The enabled next-page control the map names (role + exact normalized label), or undefined (absent, disabled, a gate). */
export function findNext(root: DomLike, map: ExtractionMap, opts: TableOpts = {}): DomLike | undefined {
  const hit = locateNext(root, map, opts);
  return hit && !hit.disabled ? hit.el : undefined;
}

// ---------- reading ----------

const emptyResult = (error: "no_source" | "bad_map" | "read_failed"): ReadResult => ({
  ok: false, error, missing: [], rows: [], next: "absent", page_key: fnv64("[]"),
});

/** Reads the values of the source the map names, one row per item, cells in `map.columns` order (R2: code only). */
export function readSource(root: DomLike, map: ExtractionMap, opts: ReadOpts = {}): ReadResult {
  try {
    const maxRows = Math.min(opts.maxRows ?? EXTRACT_LIMITS.rowsPerPage, EXTRACT_LIMITS.rowsPerPage);
    const src = pick(collect(root, opts, maxRows), map);
    if (!src) return emptyResult("no_source");
    const used = new Set<number>();
    const missing: string[] = [];
    const idx = map.columns.map((c) => {
      const want = normLabel(c.header);
      const i = src.headers.findIndex((h, k) => !used.has(k) && normLabel(h) === want);
      if (i < 0) { missing.push(c.header); return -1; }
      used.add(i);
      return i;
    });
    const rows = src.rows.map((r) => idx.map((i) => (i < 0 ? "" : r[i] ?? "")));
    const hit = map.pagination ? locateNext(root, map, opts) : undefined;
    return {
      ok: true,
      missing,
      rows,
      ...(src.cut ? { cut: true } : {}),
      next: !hit ? "absent" : hit.disabled ? "disabled" : "enabled",
      page_key: fnv64(JSON.stringify(rows)),
    };
  } catch {
    return emptyResult("read_failed"); // no error text: it could quote page content
  }
}
