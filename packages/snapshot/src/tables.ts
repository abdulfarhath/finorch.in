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
//  - tiles (live run 11): at least 3 NEIGHBOUR siblings of one tag + class set with the same text paths (a product grid of
//    `div`s) are a list marked `tiles`, a column per text place (`#1`, ...). Never inside or made of table, list, menu or form
//    option parts; a tile of headings alone is a page's section titles, not a tile.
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
const LABEL_TAGS = new Set(["dt", "label", "th", "legend", "caption", ...HEADINGS]);
const LABEL_ROLES = new Set(["heading", "rowheader", "columnheader", "term"]);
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
/** Table header key: squashed and lower-cased (not gates.ts `tableLabel`, which keeps case). */
export const tableLabel = (s: string) => squash(s).toLowerCase();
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
/** Rows are kept up to this many JSON characters (the page could be huge). */
const ROW_CHARS = 4_000_000;
type Got = Omit<Raw, "index" | "caption" | "el">;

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
  /** The source element (document order, for the next-page control search). */
  el: DomLike;
  /** The DATA elements of the source (rows / items / dd). A control inside one is a row action, never a pager. */
  data: DomLike[];
  caption?: string;
  /** D-pop7d: a numbered list (`<ol>`): markup only. */
  numbered?: true;
  /** Live run 11: a grid of repeated tiles (readTiles): markup only. */
  tiles?: true;
  /** Display headers (value-like or empty ones replaced by `#<i+1>`). */
  headers: string[];
  /** One array per data row, indexed like `headers`. */
  rows: string[][];
  /** Data rows seen, also past `maxRows`. */
  rowCount: number;
  cut: boolean;
}

/** Text that is, or looks like, a value (id, number, date, mixed letters + digits): never shown to the AI as a label. */
const valueLike = (t: string) => looksLikeValue(t) || isNumeric(t) || isDateShape(t) || isIdShape(t);
// Residual risk (documented, accepted): header cells are treated as page labels, like control labels in core.ts
// `keep(..., always)`. A pivot table whose column headers are plain names (no digits, no id shape), e.g. one column
// per client, is still shown as headers. Only value-shaped headers become `#<i+1>`.
const displayHeader = (raw: string, i: number): string => {
  const t = clipTo(squash(raw), EXTRACT_LIMITS.label);
  return t === "" || valueLike(t) ? `#${i + 1}` : t;
};
const isPlaceholder = (h: string) => /^#\d+$/.test(h);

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

/** Rows of a table element: tr / role=row below it, not inside a nested table. `thead` rows are flagged head, `tfoot` rows foot. */
function tableRows(table: DomLike, rd: Reader): { row: DomLike; head: boolean; foot: boolean }[] {
  const out: { row: DomLike; head: boolean; foot: boolean }[] = [];
  const walk = (n: DomLike, head: boolean, foot: boolean) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1) continue;
      if (isRowEl(c)) out.push({ row: c, head, foot });
      else if (isTableEl(c)) continue;
      else walk(c, head || tagOf(c) === "thead", foot || tagOf(c) === "tfoot");
    }
  };
  walk(table, false, false);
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

/** A caption from <caption>, aria-label or aria-labelledby only (never a nearby heading: it can hold data). Value-like = dropped. */
function captionOf(el: DomLike, rd: Reader): string | undefined {
  let cap = "";
  for (const c of elKids(el)) if (tagOf(c) === "caption") { cap = rd.sq(c); break; }
  cap ||= squash(attr(el, "aria-label") ?? "") || rd.byRef(el);
  cap = clipTo(cap, EXTRACT_LIMITS.label);
  return cap && !valueLike(cap) ? cap : undefined;
}

interface Placed { cell: DomLike; r: number; c: number; cs: number; rs: number }
/** Grid positions of every cell, honoring colspan and rowspan (a spanned position is skipped by the cells after it). */
function placeGrid(rows: readonly (readonly DomLike[])[]): Placed[][] {
  const occ = rows.map(() => new Set<number>());
  return rows.map((cells, r) => {
    const placed: Placed[] = [];
    let p = 0;
    for (const cell of cells) {
      while (occ[r]!.has(p)) p++;
      const cs = span(cell, "colspan");
      const rs = span(cell, "rowspan");
      placed.push({ cell, r, c: p, cs, rs });
      for (let rr = r; rr < Math.min(r + rs, rows.length); rr++) for (let cc = p; cc < p + cs; cc++) occ[rr]!.add(cc);
      p += cs;
    }
    return placed;
  });
}

/**
 * A row that holds only controls (a pager written as a list or a row of buttons) is not data: its controls stay
 * visible to the control search. Any other row / item is data and its controls are row actions.
 */
function controlOnly(n: DomLike, rd: Reader): boolean {
  let found = false;
  const w = (c: DomLike, depth: number): string => {
    if (c.nodeType === TEXT) return c.nodeValue ?? "";
    if (!isEl(c) || depth > 3 * ATTR_DEPTH) return "";
    if (SKIP_TAGS.has(tagOf(c)) || rd.hid(c) === 1) return "";
    if (controlOf(c, rd)) { found = true; return ""; }
    if (VALUE_TAGS.has(tagOf(c))) return "";
    return kidsOf(c).map((k) => w(k, depth + 1)).join(" ");
  };
  const t = squash(kidsOf(n).map((k) => w(k, 0)).join(" "));
  return found && t === "";
}

/** Table / grid -> Raw, or a fields source (2-column th/td rows), or undefined (no header, no rows). */
function readTable(el: DomLike, rd: Reader, maxRows: number): Got | undefined {
  const rows = tableRows(el, rd);
  const info = rows.filter((r) => !r.foot).map((r) => ({ ...r, cells: cellsOf(r.row, rd) })).filter((r) => r.cells.length > 0);
  if (info.length === 0) return undefined;
  // fields: every row is exactly a label cell then a value cell
  if (info.every((r) => r.cells.length === 2 && isLabelCell(r.cells[0]!) && !isHeaderCell(r.cells[1]!) && !isLabelCell(r.cells[1]!) && !r.head)) {
    const headers = info.map((r, i) => displayHeader(rd.sq(r.cells[0]!), i));
    return { kind: "fields", headers, rows: [info.map((r) => clipTo(rd.sq(r.cells[1]!), EXTRACT_LIMITS.cell))], rowCount: 1, cut: false, data: info.map((r) => r.row) };
  }
  const isHeaderRow = (r: (typeof info)[number]) => r.head || r.cells.every(isHeaderCell);
  const firstData = info.findIndex((r) => !isHeaderRow(r));
  const H = firstData < 0 ? info.length : firstData;
  if (H === 0) return undefined;
  const grid = placeGrid(info.map((r) => r.cells));
  // Header grid over ALL header rows: each column's header is the path of distinct header texts covering it, top to bottom.
  const cover: (Placed | undefined)[][] = Array.from({ length: H }, () => []);
  let width = 0;
  for (let r = 0; r < H; r++) {
    for (const pl of grid[r]!) {
      width = Math.max(width, pl.c + pl.cs);
      for (let rr = r; rr < Math.min(r + pl.rs, H); rr++) for (let cc = pl.c; cc < pl.c + pl.cs; cc++) cover[rr]![cc] = pl;
    }
  }
  const headText = (c: DomLike) => rd.sq(c) || squash(attr(c, "aria-label") ?? "") || squash(attr(c, "title") ?? "");
  const headCols: { text: string; pos: number }[] = [];
  for (let c = 0; c < width && headCols.length < EXTRACT_LIMITS.cols; c++) {
    const bottom = cover[H - 1]![c];
    if (bottom && bottom === cover[H - 1]![c - 1]) continue; // a colspan in the bottom header row: one column, the first
    const parts: string[] = [];
    const seenPl = new Set<Placed>();
    let any = false;
    for (let h = 0; h < H; h++) {
      const pl = cover[h]![c];
      if (!pl || seenPl.has(pl)) continue;
      seenPl.add(pl);
      any = true;
      const t = clipTo(headText(pl.cell), EXTRACT_LIMITS.label);
      if (t !== "" && !valueLike(t) && !parts.includes(t)) parts.push(t);
    }
    if (any) headCols.push({ text: parts.join(" / "), pos: c });
  }
  const headers = headCols.map((h, i) => displayHeader(h.text, i));
  const out: string[][] = [];
  const data: DomLike[] = [];
  let rowCount = 0;
  let chars = 0;
  const carry = new Map<number, { text: string; left: number }>();
  for (let ri = H; ri < info.length; ri++) {
    const r = info[ri]!;
    const byPos = new Map<number, string>();
    for (const [cc, g] of carry) {
      byPos.set(cc, g.text);
      if (--g.left <= 0) carry.delete(cc);
    }
    if (isHeaderRow(r)) continue;
    if (!controlOnly(r.row, rd)) data.push(r.row);
    rowCount++;
    if (out.length >= maxRows || chars >= ROW_CHARS) continue; // counted, not read
    for (const pl of grid[ri]!) {
      const t = clipTo(rd.sq(pl.cell), EXTRACT_LIMITS.cell);
      for (let cc = pl.c; cc < pl.c + pl.cs; cc++) {
        byPos.set(cc, t);
        if (pl.rs > 1) carry.set(cc, { text: t, left: pl.rs - 1 });
      }
    }
    const row = headCols.map((h) => byPos.get(h.pos) ?? "");
    chars += JSON.stringify(row).length;
    out.push(row);
  }
  return { kind: "table", headers, rows: out, rowCount, cut: rowCount > out.length, data };
}

/** dl: dt -> dd. Several dd after one dt are joined by a space. */
function readDl(el: DomLike, rd: Reader): Got | undefined {
  const pairs: { label: string; value: string }[] = [];
  const dds: DomLike[] = [];
  const walk = (n: DomLike) => {
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1 || tagOf(c) === "dl") continue;
      const t = tagOf(c);
      if (t === "dt") pairs.push({ label: rd.sq(c), value: "" });
      else if (t === "dd") { dds.push(c); const p = pairs[pairs.length - 1]; if (p) p.value = squash(`${p.value} ${rd.sq(c)}`); }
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
    data: dds,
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
      // An aria-label is a column label only on label-like markup (heading, term, header cell); on any other element it
      // can name a person or a thing (an avatar), which is data.
      const al = LABEL_TAGS.has(t) || LABEL_ROLES.has(roleAttr(c)) ? squash(attr(c, "aria-label") ?? "") : "";
      const v = rd.sq(c);
      if (al && v && !VALUE_TAGS.has(t)) { out.push({ label: al, value: v }); continue; }
      walk(c, depth + 1);
    }
  };
  walk(item, 0);
  return out;
}

function readList(el: DomLike, rd: Reader, maxRows: number): Got | undefined {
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
    const pairs = itemPairs(it, rd).filter((p) => squash(p.label) !== "" && !valueLike(clipTo(squash(p.label), EXTRACT_LIMITS.label)));
    return pairs.length > 0 ? pairs : [{ label: "", value: rd.sq(it) }];
  });
  const rawHeaders: string[] = [];
  for (const ps of parsed) for (const p of ps) if (p.label !== "" && !labels.includes(p.label)) labels.push(p.label);
  if (labels.length === 0) rawHeaders.push("");
  else rawHeaders.push(...labels.slice(0, EXTRACT_LIMITS.cols));
  const headers = rawHeaders.map((h, i) => displayHeader(h, i));
  const rows: string[][] = [];
  let chars = 0;
  for (const ps of parsed) {
    if (rows.length >= maxRows || chars >= ROW_CHARS) break;
    const row = rawHeaders.map((h) => clipTo(ps.find((p) => p.label === h)?.value ?? "", EXTRACT_LIMITS.cell));
    chars += JSON.stringify(row).length;
    rows.push(row);
  }
  return { kind: "list", ...(tagOf(el) === "ol" ? { numbered: true as const } : {}), headers, rows, rowCount: items.length, cut: items.length > rows.length, data: items.filter((it) => !controlOnly(it, rd)) };
}
const isListEl = (n: DomLike) => ["ul", "ol"].includes(tagOf(n)) || roleAttr(n) === "list";

// ---------- tiles (live run 11, shop-search: a shop site's product grid) ----------
//
// A grid of repeated tiles that is no list or table in the markup: sibling elements with the same tag and classes, each with
// the same inner shape (the same paths to its text), such as a shop's product cards (`div.col-sm-4` > price `h2`, name `p`,
// "Add to cart" link) or a site's search results in `div`s. Before, no source held them: the map AI had only the category
// and brand lists and answered none, 3 times ("I could not read the product names after 3 tries"). Structure only, no word
// list: at least MIN_TILES neighbour siblings of one signature whose text paths match; a column per text path (in tile order), text in
// a control (a link or button) is not data, and a column that repeats an earlier one in every tile (a hover overlay that
// shows the same price and name again) is dropped. The headers are places (`#1`, `#2`, ...): a tile has no header cells, and
// its texts are values (R3). The caption is the container's own heading (a heading child that is no tile: "Searched
// Products"). Marked `tiles` for the AI (markup only).
const MIN_TILES = 3;
const TILE_PATH_DEPTH = 8;
const sigOf = (n: DomLike) => `${tagOf(n)}.${(attr(n, "class") ?? "").split(/\s+/).filter(Boolean).sort().join(".")}`;

/** The text leaves of one tile: [path, text] in document order (controls, fields, hidden parts and nested tables/lists' own controls skipped). */
function tileLeaves(tile: DomLike, rd: Reader): [string, string][] {
  const out: [string, string][] = [];
  const walk = (n: DomLike, path: string, depth: number) => {
    if (depth > TILE_PATH_DEPTH) return;
    for (const c of elKids(n)) {
      if (rd.hid(c) === 1 || SKIP_TAGS.has(tagOf(c)) || VALUE_TAGS.has(tagOf(c)) || controlOf(c, rd) || isTableEl(c)) continue;
      const p = `${path}/${sigOf(c)}`;
      const own = kidsOf(c).some((k) => k.nodeType === TEXT && squash(k.nodeValue ?? "") !== "");
      if (own) { const t = rd.sq(c); if (t) out.push([p, t]); continue; }
      walk(c, p, depth + 1);
    }
  };
  walk(tile, "", 0);
  return out;
}

/** Parts of a table, a list, a form control or a menu: their own reader covers them, they are never a tile or a grid. */
const NO_TILE_TAGS = new Set(["table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "colgroup", "ul", "ol", "li", "dl", "dt", "dd", "select", "optgroup", "option", "datalist", "menu"]);
const NO_TILE_ROLES = new Set(["table", "grid", "treegrid", "rowgroup", "row", "cell", "gridcell", "rowheader", "columnheader", "list", "listitem", "listbox", "option", "menu", "menubar", "menuitem", "tablist", "tab", "tree", "treeitem"]);
const noTile = (n: DomLike) => NO_TILE_TAGS.has(tagOf(n)) || NO_TILE_ROLES.has(roleAttr(n));

function readTiles(el: DomLike, rd: Reader, maxRows: number): (Got & { caption?: string }) | undefined {
  if (noTile(el)) return undefined;
  const kids = elKids(el).filter((k) => rd.hid(k) !== 1 && !SKIP_TAGS.has(tagOf(k)));
  // Runs of NEIGHBOUR siblings of one signature: a grid's tiles stand side by side (a page's section wrappers, apart from each
  // other between paragraphs, are no grid).
  const groups: DomLike[][] = [];
  let run: DomLike[] = [];
  for (const k of kids) {
    const fit = !(noTile(k) || HEADINGS.has(tagOf(k)) || controlOf(k, rd));
    if (fit && run.length && sigOf(run[0]!) === sigOf(k)) { run.push(k); continue; }
    if (run.length) groups.push(run);
    run = fit ? [k] : [];
  }
  if (run.length) groups.push(run);
  let best: { tiles: DomLike[]; leaves: [string, string][][]; paths: string[] } | undefined;
  for (const g of groups) {
    if (g.length < MIN_TILES) continue;
    const leaves = g.map((t) => tileLeaves(t, rd));
    // The shape most tiles share (their text paths, in order); tiles of another shape are no rows of this grid. A shape of
    // headings alone is a page's section titles, not a tile.
    const shapes = new Map<string, number>();
    for (const ls of leaves) if (ls.some(([p]) => !HEADINGS.has(p.slice(p.lastIndexOf("/") + 1).split(".")[0]!))) { const k = ls.map((x) => x[0]).join("|"); shapes.set(k, (shapes.get(k) ?? 0) + 1); }
    const top = [...shapes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (!top || top[1] < MIN_TILES) continue;
    const keep = g.map((t, i) => ({ t, ls: leaves[i]! })).filter((x) => x.ls.map((y) => y[0]).join("|") === top[0]);
    if (!best || keep.length > best.tiles.length) best = { tiles: keep.map((x) => x.t), leaves: keep.map((x) => x.ls), paths: top[0].split("|") };
  }
  if (!best) return undefined;
  // A column that equals an earlier column in every tile is a copy (a hover overlay): dropped.
  const cols = best.paths.map((_, i) => i).filter((i) => !best!.paths.slice(0, i).some((_, j) => best!.leaves.every((ls) => ls[j]![1] === ls[i]![1])))
    .slice(0, EXTRACT_LIMITS.cols);
  const headers = cols.map((_, i) => `#${i + 1}`);
  const rows: string[][] = [];
  let chars = 0;
  for (const ls of best.leaves) {
    if (rows.length >= maxRows || chars >= ROW_CHARS) break;
    const row = cols.map((i) => clipTo(ls[i]![1], EXTRACT_LIMITS.cell));
    chars += JSON.stringify(row).length;
    rows.push(row);
  }
  const head = kids.find((k) => HEADINGS.has(tagOf(k)) || roleAttr(k) === "heading");
  const cap = head ? clipTo(rd.sq(head), EXTRACT_LIMITS.label) : "";
  return {
    kind: "list", tiles: true, headers, rows, rowCount: best.tiles.length, cut: best.tiles.length > rows.length, data: best.tiles,
    ...(cap && !valueLike(cap) ? { caption: cap } : {}),
  };
}

// ---------- facts (run 3: "githb react repo how many stars") ----------
//
// A public fact the page shows outside any table or list: a count beside its name in ONE short element ("Star 251k",
// "251k stars", "Issues 910", "21,853 Commits"). Before, no source held it: EXTRACT found no table with the star count, the
// run's final check could not see the masked number, and the run stopped with "I could not read the star count". The facts
// of a page are one `fields` source (headers = the names, one row = the counts), read by code like any cell (R2); the AI
// sees only the names and the shape counts (R3). Structure only, no word list: one number token (digits with separators, an
// optional k / M / B, %, ° or currency mark), 1 to 4 words of letters beside it, the whole element at most FACT_TEXT_MAX
// characters, and the innermost element that holds that text. Never inside a table (its cells are the table's), never a
// field's value (text() skips inputs), never a name that looks like a value (looksLikeValue: an email, a PAN, an id).
// The name reaches the map AI, so it must be page wording, not user content ("Chinnu Kumar 3" is a chat's unread badge): it
// counts when its holder is a button or tab (the value-blind snapshot shows a button's text to the AI anyway) or when every
// word of it starts with a small letter ("251k stars", "6.6k watching"; a person's or a firm's name starts with a capital,
// and a script without letter case never counts). Residual risk (documented, accepted): a lower-case name beside a number.
const FACT_TEXT_MAX = 60;
const FACT_WORDS_MAX = 4;
const FACT_LABEL_MAX = 40;
const FACTS_MAX = 30;
const COUNT_TOKEN = /^[+\-−]?\p{Sc}?\d[\d,.]*(?:[kKmMbB]|%|°[CcFf]?|\p{Sc})?\+?$/u;
/** The (name, count) a short text holds, or undefined: exactly one count token and 1..4 words with letters and no digit. */
export function factOf(text: string, button = false): { label: string; value: string } | undefined {
  const t = squash(text);
  if (t === "" || t.length > FACT_TEXT_MAX) return undefined;
  const toks = t.split(" ");
  const nums = toks.filter((w) => COUNT_TOKEN.test(w));
  if (nums.length !== 1) return undefined;
  const words = toks.filter((w) => !COUNT_TOKEN.test(w)).map((w) => w.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "")).filter(Boolean);
  if (words.length === 0 || words.length > FACT_WORDS_MAX || words.some((w) => /\d/.test(w))) return undefined;
  const label = words.join(" ");
  if (label.length > FACT_LABEL_MAX || valueLike(label)) return undefined;
  // Live run 13 (weather-hyderabad): "Feels Like 77°", "High 84°" were never facts (capitalised), the run read the lead paragraph
  // and the answer had no temperature. A reading with a measuring unit (°, °C, °F, %) is page wording, not a name with a badge.
  const reading = UNIT_TOKEN.test(nums[0]!) && toks[toks.length - 1] === nums[0]; // the name first, then the reading ("High 84°")
  if (!button && !reading && !words.every((w) => /^\p{Ll}/u.test(w))) return undefined; // page wording, never a name (see above)
  return { label, value: nums[0]! };
}
/** A count token with a measuring unit: degrees (°, °C, °F) or percent. Never a currency or a k / M count. */
const UNIT_TOKEN = /^[+\-−]?\d[\d,.]*(?:°[CcFf]?|%)$/u;
/**
 * Live run 13 (weather-hyderabad): the page's main reading stands ALONE in its element ("77°", the big current temperature), with
 * no words beside it. Such a lone reading with a unit is a fact too; its name is code's own words with the unit ("Reading shown
 * alone (°)"), never page text, so no page word reaches the AI. Its value keeps the unit, so the answer does too.
 */
export const LONE_READING = "Reading shown alone";
export function loneReadingOf(text: string): { label: string; value: string } | undefined {
  const t = squash(text);
  if (!UNIT_TOKEN.test(t)) return undefined;
  return { label: `${LONE_READING} (${t.includes("%") ? "%" : "°"})`, value: t };
}
const LONE_MAX = 4;
const FACT_BUTTON_ROLES = new Set(["button", "tab", "menuitem"]);
const buttonish = (n: DomLike) => {
  const r = roleAttr(n);
  if (r) return FACT_BUTTON_ROLES.has(r);
  const t = tagOf(n);
  return t === "button" || (t === "input" && BUTTON_INPUTS.has((attr(n, "type") ?? "").toLowerCase()));
};

/** The facts source of the page (see factOf), or undefined when the page shows none. */
function readFacts(root: DomLike, rd: Reader): Got | undefined {
  const found: { label: string; value: string }[] = [];
  /** Squashed static text of `n` (capped: past the cap no ancestor can be a fact), recording the innermost facts below. */
  const walk = (n: DomLike, inTable: boolean): string => {
    if (n.nodeType === TEXT) return n.nodeValue ?? "";
    if (!isEl(n)) return "";
    const tag = tagOf(n);
    if (SKIP_TAGS.has(tag) || VALUE_TAGS.has(tag) || n.isContentEditable || editable(n) || VALUE_ROLES.has(roleAttr(n))) return "";
    const h = rd.hid(n);
    if (h === 1) return "";
    const table = inTable || isTableEl(n);
    const parts: string[] = [];
    const kids: string[] = [];
    const from = found.length;
    for (const c of kidsOf(n)) {
      const t = walk(c, table);
      if (c.nodeType === TEXT) { if (h !== 2) parts.push(t); } else { parts.push(t); kids.push(squash(t)); }
    }
    const own = squash(parts.join(" ")).slice(0, 2 * FACT_TEXT_MAX);
    if (!table && found.length < FACTS_MAX && !kids.includes(own)) {
      const lone = found.filter((x) => x.label.startsWith(LONE_READING)).length;
      const f = factOf(own, buttonish(n)) ?? (lone < LONE_MAX ? loneReadingOf(own) : undefined);
      // A reading found alone just below ("High <span>84°</span>") is this named fact's value: kept once, under its name.
      if (f && !f.label.startsWith(LONE_READING)) for (let i = found.length - 1; i >= from; i--) if (found[i]!.label.startsWith(LONE_READING) && found[i]!.value === f.value) found.splice(i, 1);
      if (f && !found.some((x) => x.label === f.label && x.value === f.value)) found.push(f);
    }
    return own;
  };
  walk(root, false);
  if (found.length === 0) return undefined;
  const seen = new Map<string, number>();
  const headers = found.map((f) => {
    const k = tableLabel(f.label);
    const n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return clipTo(n === 1 ? f.label : `${f.label} (${n})`, EXTRACT_LIMITS.label);
  });
  return { kind: "fields", headers, rows: [found.map((f) => clipTo(f.value, EXTRACT_LIMITS.cell))], rowCount: 1, cut: false, data: [] };
}

// ---------- lead paragraph (live run 6) ----------
// "Tell me its first sentence" (encyclopedia), "what the <dialog> element is for, in one line" (a reference site): the answer is the article's
// opening paragraph, which is no table, list or count, so EXTRACT found no source and the run handed the user "read the
// first sentence" (L1 stuck, runs 5 and 6). The page's lead paragraph is now one more `fields` source. Its header is our own
// fixed word (never page text, R3); its caption is the page's main heading (a heading is always shown in the AI table
// anyway), dropped when it looks like a value. The paragraph itself is read by code and shown on the owner's card only (R2).
export const LEAD_HEADER = "Lead paragraph";
/** Shorter than this, a paragraph is a caption, a date line or an empty placeholder (encyclopedia's p.mw-empty-elt). */
const LEAD_MIN_CHARS = 40;
/** A paragraph inside one of these is page furniture or another source, not the article's opening. */
const LEAD_SKIP_TAGS = new Set(["nav", "header", "footer", "aside", "form", "figure", "figcaption", "blockquote", "li", "dl", "button", "a"]);
const LEAD_SKIP_ROLES = new Set(["navigation", "banner", "contentinfo", "complementary", "search", "dialog", "alert", "menu", "list", "listitem"]);

/** The first shown paragraph of at least LEAD_MIN_CHARS after the page's first shown h1 (or undefined: no h1, no such paragraph). */
function readLead(root: DomLike, rd: Reader): (Got & { caption?: string; el: DomLike }) | undefined {
  let h1: DomLike | undefined;
  let found: { el: DomLike; text: string } | undefined;
  const visit = (n: DomLike, skip: boolean) => {
    if (found || !isEl(n)) return;
    const tag = tagOf(n);
    if (SKIP_TAGS.has(tag) || rd.hid(n) === 1) return;
    // A closed <details> shows its <summary> only (a reference site's "Baseline" box sits between the heading and the lead).
    if (tag === "details" && attr(n, "open") === null) return;
    const out = skip || LEAD_SKIP_TAGS.has(tag) || LEAD_SKIP_ROLES.has(roleAttr(n)) || isTableEl(n) || isListEl(n);
    if (!h1 && tag === "h1") { if (rd.sq(n)) h1 = n; return; }
    if (h1 && tag === "p" && !out) {
      const t = rd.sq(n);
      if (t.length >= LEAD_MIN_CHARS) { found = { el: n, text: t }; return; }
    }
    for (const c of kidsOf(n)) visit(c, out);
  };
  visit(root, false);
  if (!h1 || !found) return undefined;
  const head = rd.sq(h1);
  const caption = head && !looksLikeValue(head) ? clipTo(head, EXTRACT_LIMITS.label) : undefined;
  return { kind: "fields", headers: [LEAD_HEADER], rows: [[clipTo(found.text, EXTRACT_LIMITS.cell)]], rowCount: 1, cut: false, data: [], el: found.el, ...(caption ? { caption } : {}) };
}

// ---------- page title (live run 8) ----------
// docs-three-pages: "open the File system page, then Path, then URL, and tell me the title of each". The reference site's api pages
// hold ~500 lists and tables and the site name in their one h1 ("Node.js v26.15.0 documentation"); the page's own title is
// an h2. No source held a title, and the 30-source cap was full before facts and lead were added, so EXTRACT "read the first
// page title" failed 3 times and the run handed the user the step. The document's <title> is now one more `fields` source,
// with our fixed header (never page text, R3); the title itself is read by code and shown on the owner's card only (R2).
export const TITLE_HEADER = "Page title";
function readTitle(root: DomLike): Got | undefined {
  const t = squash(root.ownerDocument?.title ?? "");
  if (!t) return undefined;
  return { kind: "fields", headers: [TITLE_HEADER], rows: [[clipTo(t, EXTRACT_LIMITS.cell)]], rowCount: 1, cut: false, data: [] };
}

/** Every source of the page in page order (internal: carries the cell texts). The page's facts, lead paragraph and title come
 *  last, and keep their room under the source cap (live run 8: on a page of 500 lists they were cut). */
/** Candidates gathered past the source room (a multiple of it), so a page's data sources after its menus are still seen. */
const SCAN_OVER = 4;
/**
 * The sources kept under the room: all when they fit; else data sources first, then menus (a list, not a tile grid, whose every
 * item is only a link or button: `data` holds no item), each in document order; the kept ones stay in document order.
 */
export function keepSources<R extends { kind: string; tiles?: true; data: readonly unknown[] }>(found: readonly R[], room: number): R[] {
  if (found.length <= room) return [...found];
  const menu = (r: R) => r.kind === "list" && !r.tiles && r.data.length === 0;
  const keep = new Set([...found.filter((r) => !menu(r)), ...found.filter(menu)].slice(0, Math.max(0, room)));
  return found.filter((r) => keep.has(r));
}

function collect(root: DomLike, opts: TableOpts, maxRows: number): Raw[] {
  const rd = makeReader(opts);
  const out: Raw[] = [];
  const facts = readFacts(root, rd);
  const lead = readLead(root, rd);
  const title = readTitle(root);
  const room = EXTRACT_LIMITS.sources - [facts, lead, title].filter(Boolean).length;
  // Live run 12 (weather-hyderabad): a page of many menus (a weather site: nav, location, news and footer link lists) filled the
  // source cap in document order before its forecast, and the map AI answered that no source held the temperature. Candidates
  // are gathered past the cap (bounded); when there are more than the room, a menu (a list whose every item is only a link or
  // button: no data item) yields first. The kept sources keep document order, so their indices stay stable between reads.
  const found: Raw[] = [];
  const visit = (n: DomLike) => {
    if (!isEl(n) || found.length >= room * SCAN_OVER) return;
    const tag = tagOf(n);
    if (SKIP_TAGS.has(tag) || rd.hid(n) === 1) return;
    let got: Got | undefined;
    if (isTableEl(n)) got = readTable(n, rd, maxRows);
    else if (tag === "dl") got = readDl(n, rd);
    else if (isListEl(n)) got = readList(n, rd, maxRows);
    else got = readTiles(n, rd, maxRows);
    if (got && got.headers.length > 0) {
      const caption = captionOf(n, rd) ?? (got as { caption?: string }).caption;
      found.push({ ...got, index: found.length, el: n, ...(caption ? { caption } : {}) });
    }
    for (const c of kidsOf(n)) visit(c);
  };
  visit(root);
  for (const r of keepSources(found, room)) out.push({ ...r, index: out.length });
  if (facts) out.push({ ...facts, index: out.length, el: root });
  if (lead) out.push({ ...lead, index: out.length });
  if (title) out.push({ ...title, index: out.length, el: root });
  return out;
}

/** Structure of the page for the AI (R3): headers, captions, counts, shapes, controls. No cell value. */
export function scanStructure(root: DomLike, opts: ScanOpts = {}): PageStructure {
  const raws = collect(root, opts, Number.POSITIVE_INFINITY);
  const sources: SourceInfo[] = raws.map((r) => ({
    index: r.index,
    kind: r.kind,
    ...(r.caption ? { caption: r.caption } : {}),
    ...(r.numbered ? { numbered: true as const } : {}),
    ...(r.tiles ? { tiles: true as const } : {}),
    headers: r.headers,
    rows: r.rowCount,
    shapes: r.headers.map((_, i) => shapeOf(r.rows, i)),
  }));
  const controls = listControls(root, opts, { skip: dataOf(raws) }).map((c) => c.info);
  return { url_path: clipTo(opts.url_path ?? "", 500), sources, controls };
}

// ---------- finding the mapped source ----------

interface Locatable { kind: ExtractKind; index: number; caption?: string | undefined; headers: readonly string[] }

/** `#k` placeholder headers (value-like or empty) carry no information: they do not count when `skip` is set. */
function matchCount(wanted: readonly string[], have: readonly string[], skip: boolean): number {
  const pool = have.map((h) => (skip && isPlaceholder(h) ? "\u0000" : tableLabel(h)));
  let n = 0;
  for (const w of (skip ? wanted.filter((x) => !isPlaceholder(x)) : wanted).map(tableLabel)) {
    const i = pool.indexOf(w);
    if (i >= 0) { n++; pool[i] = "\u0000"; }
  }
  return n;
}

function pick<T extends Locatable>(items: readonly T[], map: ExtractionMap): T | undefined {
  const want = map.source.headers;
  const cap = map.source.caption === undefined ? undefined : tableLabel(map.source.caption);
  const skip = want.some((w) => !isPlaceholder(w)); // a map of only placeholders can still match by placeholders
  const need = skip ? want.filter((w) => !isPlaceholder(w)).length : want.length;
  const scored = items
    .filter((s) => s.kind === map.source.kind)
    .map((s) => ({ s, m: matchCount(want, s.headers, skip) }))
    .filter((x) => x.m * 2 >= need && x.m > 0);
  if (scored.length === 0) return undefined;
  const best = Math.max(...scored.map((x) => x.m));
  const tied = scored.filter((x) => x.m === best).map((x) => x.s);
  const sameCap = cap === undefined ? [] : tied.filter((s) => s.caption !== undefined && tableLabel(s.caption) === cap);
  const pool = sameCap.length > 0 ? sameCap : tied;
  return [...pool].sort((a, b) => Math.abs(a.index - map.source.index) - Math.abs(b.index - map.source.index) || a.index - b.index)[0];
}

/** The source of a scanned structure that the map names (most map headers match by exact normalized text), or undefined. */
export function findSource(sources: readonly SourceInfo[], map: ExtractionMap): SourceInfo | undefined {
  return pick(sources, map);
}

// ---------- controls ----------

interface Control { el: DomLike; info: ControlInfo; disabled: boolean; /** After the end of the mapped source in document order. */ after: boolean }
const dataOf = (raws: readonly Raw[]) => new Set(raws.flatMap((r) => r.data));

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

interface ListOpts {
  /** Data rows / items / dd values of the sources: no control inside is listed (row actions are not page controls). */
  skip?: Set<DomLike>;
  /** No cap and no dedupe (the next-page search must see every control). */
  all?: boolean;
  /** The mapped source: controls met after its subtree get `after`. */
  src?: DomLike | undefined;
}
function listControls(root: DomLike, opts: TableOpts, lo: ListOpts = {}): Control[] {
  const rd = makeReader(opts);
  const out: Control[] = [];
  const seen = new Set<string>();
  let passed = lo.src === undefined;
  const visit = (n: DomLike) => {
    if (!isEl(n) || (!lo.all && out.length >= EXTRACT_LIMITS.controls)) return;
    if (SKIP_TAGS.has(tagOf(n)) || rd.hid(n) === 1 || lo.skip?.has(n)) return;
    const c = controlOf(n, rd);
    if (c) {
      const label = clipTo(c.labels[0] ?? "", EXTRACT_LIMITS.label);
      // Run 3: a label that holds a count ("251k stars", "Issues 910") carries a value: never listed for the AI (R3).
      if (label && !valueLike(label) && !squash(label).split(" ").some((w) => COUNT_TOKEN.test(w))) {
        const disabled = attr(n, "disabled") !== null || n.disabled === true || attr(n, "aria-disabled") === "true";
        const key = `${c.role}|${tableLabel(label)}|${disabled}`;
        if (lo.all || !seen.has(key)) {
          seen.add(key);
          out.push({ el: n, disabled, after: passed, info: { role: c.role, label, ...(disabled ? { disabled: true } : {}) } });
        }
      }
    }
    for (const k of kidsOf(n)) visit(k);
    if (n === lo.src) passed = true;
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
/**
 * The next-page control of the map: every control is searched (no cap); controls inside data rows are ignored. With
 * several matches the one nearest AFTER the mapped source in document order wins, then the nearest before it.
 */
function locateNext(root: DomLike, map: ExtractionMap, opts: TableOpts, raws: readonly Raw[]): NextHit | undefined {
  const next = map.pagination?.next;
  if (!next) return undefined;
  const want = tableLabel(next.label);
  const src = pick(raws, map);
  const hits = listControls(root, opts, { skip: dataOf(raws), all: true, src: src?.el })
    .filter((c) => c.info.role === next.role && tableLabel(c.info.label) === want && !gated(c.el, opts));
  const live = hits.find((h) => h.after) ?? hits[hits.length - 1];
  return live ? { el: live.el, disabled: live.disabled } : undefined;
}

/** The enabled next-page control the map names (role + exact normalized label), or undefined (absent, disabled, a gate). */
export function findNext(root: DomLike, map: ExtractionMap, opts: TableOpts = {}): DomLike | undefined {
  const hit = locateNext(root, map, opts, collect(root, opts, 0));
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
    const raws = collect(root, opts, maxRows);
    const src = pick(raws, map);
    if (!src) return emptyResult("no_source");
    const used = new Set<number>();
    const missing: string[] = [];
    const idx = map.columns.map((c) => {
      const want = tableLabel(c.header);
      const i = src.headers.findIndex((h, k) => !used.has(k) && tableLabel(h) === want);
      if (i < 0) { missing.push(c.header); return -1; }
      used.add(i);
      return i;
    });
    const rows = src.rows.map((r) => idx.map((i) => (i < 0 ? "" : r[i] ?? "")));
    const hit = map.pagination ? locateNext(root, map, opts, raws) : undefined;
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
