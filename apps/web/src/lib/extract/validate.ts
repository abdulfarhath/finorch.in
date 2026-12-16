/**
 * Feature #7 (D-ext1) step (c): code checks the rows the page reader returned, by each column's type. No model sees a
 * value (R2). A bad cell keeps its raw text in the row (nothing is lost) and adds a problem; a problem holds only a
 * kind, a row number, a field name and a count, never a cell value. No word lists: month names come from the
 * platform's Intl data, and the number and date forms are patterns.
 */
import { EXTRACT_TERMS, type ExtractColType, type MapColumn } from "@orchesh/shared";

export type ProblemKind =
  | "empty_row" | "duplicate_row" | "bad_number" | "bad_date" | "bad_percent" | "bad_id" | "empty_cell" | "cut" | "no_rows" | "missing_column" | "partial" | "late_start" | "ambiguous_date";
/** `row` is the 1-based data row of the OUTPUT (after empty rows are dropped); `col` is a field name (or a header for missing_column). */
export interface Problem { kind: ProblemKind; row?: number; col?: string; count?: number }
/** number for number / money / percent (percent as shown: 18 for "18%"), "YYYY-MM-DD" for date, string otherwise, null for empty. */
export type Cell = string | number | null;
export interface Validated {
  columns: MapColumn[];
  rows: Cell[][];
  problems: Problem[];
  /** Problems beyond the cap of MAX_PROBLEMS that are not in `problems`. */
  problems_more: number;
  summary: { rows: number; empty_rows: number; duplicate_rows: number; bad_cells: number };
}

export const MAX_PROBLEMS = 200;

// ── Numbers ────────────────────────────────────────────────────────────────

/** Western (123,456.78), Indian (1,23,456.78) and ungrouped digits. Sign and currency marks are removed before this. */
const PLAIN = /^(\d+(\.\d*)?|\.\d+)$/;
const WESTERN = /^\d{1,3}(,\d{3})+(\.\d*)?$/;
const INDIAN = /^\d{1,2}(,\d{2})*,\d{3}(\.\d*)?$/;

/** Parses a number cell, or returns undefined. Currency marks (any \p{Sc}) and spaces are dropped; a unit suffix is not. */
export function parseNumber(raw: string): number | undefined {
  let s = raw.replace(/[\p{Sc}\s]/gu, "");
  let neg = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) { neg = true; s = paren[1]!; }
  const lead = /^([+\-−])/.exec(s);
  if (lead) { if (lead[1] !== "+") neg = !neg; s = s.slice(1); }
  else if (/[+\-−]$/.test(s)) { if (!s.endsWith("+")) neg = !neg; s = s.slice(0, -1); }
  if (!PLAIN.test(s) && !WESTERN.test(s) && !INDIAN.test(s)) return undefined;
  const n = Number(s.replace(/,/g, ""));
  if (!Number.isFinite(n)) return undefined;
  return neg ? -n : n;
}

/** Percent: an optional % sign on either side, then a number (18% -> 18). */
export function parsePercent(raw: string): number | undefined {
  const s = raw.trim().replace(/^%\s*/, "").replace(/\s*%$/, "");
  return parseNumber(s);
}

// ── Dates ──────────────────────────────────────────────────────────────────

let months: string[][] | undefined;
/** Full and short month names (lower case) from the platform's English data, one pair per month. */
function monthNames(): string[][] {
  if (months) return months;
  const long = new Intl.DateTimeFormat("en", { month: "long", timeZone: "UTC" });
  const short = new Intl.DateTimeFormat("en", { month: "short", timeZone: "UTC" });
  months = Array.from({ length: 12 }, (_, m) => {
    const d = new Date(Date.UTC(2021, m, 15));
    return [long.format(d).toLowerCase(), short.format(d).toLowerCase().replace(/\.$/, "")];
  });
  return months;
}
function monthOf(token: string): number | undefined {
  const t = token.toLowerCase().replace(/\.$/, "");
  if (t.length < 3) return undefined;
  const i = monthNames().findIndex(([l, s]) => l === t || s === t || l.startsWith(t));
  return i < 0 ? undefined : i + 1;
}

const year4 = (y: string) => (y.length === 2 ? (Number(y) <= 69 ? 2000 : 1900) + Number(y) : Number(y));

function iso(y: number, m: number, d: number): string | undefined {
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return undefined;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > dim) return undefined;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A trailing time part (HH:MM[:SS[.fff]] [AM/PM] [Z]) is dropped before the date is read, like the page reader's date shape. */
const TIME_TAIL = /(?:[ T]\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?\s*(?:[AaPp]\.?[Mm]\.?)?\s*Z?)$/;
const stripTime = (raw: string) => raw.trim().replace(TIME_TAIL, "").trim();
const NUMERIC_DATE = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/;

export type DateOrder = "dmy" | "mdy";
/**
 * Day-first or month-first of a column's numeric dates (dd/mm/yyyy or mm/dd/yyyy). If any first part is above 12 the
 * column is day-first; else if any second part is above 12 it is month-first; both = a conflict (the minority cells are
 * bad dates); neither = every cell is ambiguous: day-first (India), reported once.
 */
export function dateOrderOf(cells: readonly string[]): { order: DateOrder; conflict: Set<number>; ambiguous: boolean } {
  let dayEv = 0;
  let monEv = 0;
  let amb = false;
  const parts = cells.map((c) => NUMERIC_DATE.exec(stripTime(c)));
  for (const m of parts) {
    if (!m) continue;
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a > 12) dayEv++;
    else if (b > 12) monEv++;
    else if (a !== b) amb = true;
  }
  if (dayEv > 0 && monEv > 0) {
    const order: DateOrder = monEv > dayEv ? "mdy" : "dmy";
    const conflict = new Set<number>();
    parts.forEach((m, i) => {
      if (!m) return;
      if (order === "dmy" ? Number(m[2]) > 12 && Number(m[1]) <= 12 : Number(m[1]) > 12) conflict.add(i);
    });
    return { order, conflict, ambiguous: false };
  }
  if (monEv > 0) return { order: "mdy", conflict: new Set(), ambiguous: false };
  return { order: "dmy", conflict: new Set(), ambiguous: dayEv === 0 && amb };
}

/** dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy (day first, India; `mdy` for a month-first column), yyyy-mm-dd, d Mon yyyy, dd-Mon-yyyy. Real calendar dates only. */
export function parseDate(raw: string, order: DateOrder = "dmy"): string | undefined {
  const s = stripTime(raw);
  let m = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(s);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = NUMERIC_DATE.exec(s);
  if (m) return order === "dmy" ? iso(year4(m[3]!), Number(m[2]), Number(m[1])) : iso(year4(m[3]!), Number(m[1]), Number(m[2]));
  m = /^(\d{1,2})(?:st|nd|rd|th)?[\s/.-]+(\p{L}+)\.?,?[\s/.-]+(\d{2}|\d{4})$/u.exec(s);
  if (m) {
    const mo = monthOf(m[2]!);
    return mo ? iso(year4(m[3]!), mo, Number(m[1])) : undefined;
  }
  return undefined;
}

// ── Validation ─────────────────────────────────────────────────────────────

const BAD: Record<Exclude<ExtractColType, "text">, ProblemKind> = {
  number: "bad_number", money: "bad_number", percent: "bad_percent", date: "bad_date", id: "bad_id",
};

/** A number with a degree unit ("77°", "-3 °C", "98.6°F"): a reading whose unit is part of the answer. */
const UNIT_READING = /^[+\-−]?\d[\d,.]*\s?°\s?[CcFf]?$/u;

function parseCell(type: ExtractColType, s: string, order: DateOrder = "dmy"): Cell | undefined {
  switch (type) {
    case "text": return s;
    // Live run 13 (weather-hyderabad): a reading with a measuring unit ("77°", "31 °C") is kept as shown, so the answer keeps the unit.
    case "number": case "money": return parseNumber(s) ?? (UNIT_READING.test(s) ? s : undefined);
    case "percent": return parsePercent(s);
    case "date": return parseDate(s, order);
    case "id": return /\s/.test(s) ? undefined : s;
  }
}

/** How the page loop ended (`ExtractOutcome.stop`). Anything but "end" or "limit" means part of the table was not read. */
export function validateRows(columns: MapColumn[], raw: string[][], o: { cut?: boolean; missing?: string[]; stop?: string; /** The read restarted on a later page after a lost connection: the first pages are missing. */ late?: boolean } = {}): Validated {
  const all: Problem[] = [];
  const add = (p: Problem) => { all.push(p); };
  if (o.cut) add({ kind: "cut" });
  for (const h of o.missing ?? []) add({ kind: "missing_column", col: h });
  if (o.stop !== undefined && o.stop !== "end" && o.stop !== "limit") add({ kind: "partial" });
  if (o.late) add({ kind: "late_start" });
  // dates: one order per column, decided over all its cells
  const dates = new Map<number, ReturnType<typeof dateOrderOf>>();
  columns.forEach((c, i) => {
    if (c.type !== "date") return;
    const d = dateOrderOf(raw.map((r) => (r[i] ?? "").trim()));
    dates.set(i, d);
    if (d.ambiguous) add({ kind: "ambiguous_date", col: c.field });
  });

  const rows: Cell[][] = [];
  const seen = new Set<string>();
  let emptyRows = 0;
  let dups = 0;
  let badCells = 0;
  for (const [rawIdx, r] of raw.entries()) {
    const cells = columns.map((_, i) => (r[i] ?? "").trim());
    if (cells.every((c) => c === "")) { emptyRows++; continue; }
    const rowNo = rows.length + 1;
    const key = JSON.stringify(cells);
    if (seen.has(key)) { dups++; add({ kind: "duplicate_row", row: rowNo }); }
    seen.add(key);
    rows.push(cells.map((s, i) => {
      const col = columns[i]!;
      if (s === "") {
        if (col.type !== "text") add({ kind: "empty_cell", row: rowNo, col: col.field });
        return null;
      }
      const dt = dates.get(i);
      const v = dt?.conflict.has(rawIdx) ? undefined : parseCell(col.type, s, dt?.order);
      if (v !== undefined) return v;
      badCells++;
      add({ kind: BAD[col.type as Exclude<ExtractColType, "text">], row: rowNo, col: col.field });
      return s;
    }));
  }
  if (emptyRows) all.unshift({ kind: "empty_row", count: emptyRows });
  if (rows.length === 0) all.unshift({ kind: "no_rows" });
  return {
    columns,
    rows,
    problems: all.slice(0, MAX_PROBLEMS),
    problems_more: Math.max(0, all.length - MAX_PROBLEMS),
    summary: { rows: rows.length, empty_rows: emptyRows, duplicate_rows: dups, bad_cells: badCells },
  };
}

// ── Plain words for the owner (TASTE.md) ───────────────────────────────────

const CELL_TEXT: Partial<Record<ProblemKind, string>> = {
  bad_number: "not a number", bad_date: "not a date", bad_percent: "not a percent", bad_id: "not a valid id", empty_cell: "is empty",
};
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** Short English lines for the owner. Never a cell value. Many alike cells in one column are one line. */
export function problemLines(p: Problem[], max = 8, more = 0): string[] {
  const lines: string[] = [];
  for (const x of p) if (x.kind === "no_rows") lines.push("No rows were found on the page");
  for (const x of p) if (x.kind === "partial") lines.push("Only part of the table was read: later pages are missing.");
  for (const x of p) if (x.kind === "late_start") lines.push(EXTRACT_TERMS.startedLate);
  for (const x of p) if (x.kind === "ambiguous_date") lines.push(`Dates in ${x.col ?? ""} could be day-first or month-first; read as day-first.`);
  for (const x of p) if (x.kind === "cut") lines.push("The page had more rows than can be read; the rest was cut");
  for (const x of p) if (x.kind === "missing_column") lines.push(`The column "${x.col ?? ""}" was not found on the page`);
  for (const x of p) {
    if (x.kind === "empty_row") lines.push(`${x.count ?? 1} empty ${plural(x.count ?? 1, "row", "rows")} removed`);
  }
  const groups = new Map<string, Problem[]>();
  for (const x of p) {
    if (x.kind === "duplicate_row" || CELL_TEXT[x.kind]) {
      const k = `${x.kind}|${x.col ?? ""}`;
      groups.set(k, [...(groups.get(k) ?? []), x]);
    }
  }
  for (const g of groups.values()) {
    const first = g[0]!;
    if (first.kind === "duplicate_row") {
      if (g.length <= 2) for (const x of g) lines.push(`Row ${x.row} is the same as an earlier row`);
      else lines.push(`${g.length} rows are the same as an earlier row (first: row ${first.row})`);
    } else if (g.length <= 2) {
      for (const x of g) lines.push(`Row ${x.row}, ${x.col}: ${CELL_TEXT[x.kind]}`);
    } else {
      lines.push(`${first.col}: ${g.length} cells are ${CELL_TEXT[first.kind]!.replace(/^is /, "")} (first: row ${first.row})`);
    }
  }
  const total = lines.length;
  const out = lines.slice(0, max);
  const left = total - out.length;
  if (left > 0 || more > 0) out.push(`and ${left + more} more ${plural(left + more, "problem", "problems")}`);
  return out;
}
