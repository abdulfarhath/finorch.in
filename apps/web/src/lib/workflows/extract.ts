/**
 * #5 WORKFLOWS extract block (D-integ-wf, decided by cloud integrator, 9 Dec 2026): reads the table out of the file `from`
 * (a CSV / XLSX in the workflow's work session: an upload, a skill run's download copied in by the skill block, or an
 * earlier extract) with lane/listloop's sheet reader (lib/list/sheet.ts parseSheet: code only, no model, caps on rows,
 * columns and cell size) and saves it as `as`:
 *
 *   as = file.x     the whole table, written as a plain CSV (header row + rows, every cell EXACTLY as read: a later loop
 *                   types these cells, so no formula guard rewrites "-500" to "'-500"). A loop block goes over it.
 *   as = session.x  ONE value: the table must have exactly one cell under its header (one row, one column). Anything
 *                   bigger is refused (fail closed), never cut.
 *
 * R2: the cells go from the file to the vault (session_values, encrypted) or to a session file by code; no cell is put in
 * a note, a log, an audit row or a prompt. Notes hold names and counts only.
 */
import { WORKFLOW_BLOCK_TERMS as T, isSessionFileName, labelOfName, type WorkflowBlock } from "@orchesh/shared";
import { SHEET_MIMES } from "../list/sheet-mimes";
import { parseSheet, SheetError, type Sheet } from "../list/sheet";
import type { BlockExecutor, BlockResult } from "./types";

type ExtractBlock = Extract<WorkflowBlock, { kind: "extract" }>;

const failed = (note: string): BlockResult => ({ kind: "ended", outcome: "failed", note: note.slice(0, 300) });

/** The file's table, or a plain refusal (a name or the reader's own words: row and column NUMBERS only, never a cell). */
export function readTable(name: string, f: { mime: string; bytes: Uint8Array }): { ok: true; sheet: Sheet } | { ok: false; note: string } {
  const mime = f.mime.toLowerCase().split(";")[0]!.trim();
  // shortcut: only CSV and XLSX files are read (no PDF, no old .xls, no page-extract output kept outside the session) — upgrade: a PDF table reader, and copy extract_files into the session as file.x
  if (!SHEET_MIMES.includes(mime)) return { ok: false, note: T.notTable(name) };
  try {
    return { ok: true, sheet: parseSheet(Buffer.from(f.bytes), mime) };
  } catch (e) {
    if (e instanceof SheetError) return { ok: false, note: `${name}: ${e.message}` };
    throw e;
  }
}

/** RFC 4180 CSV, cells kept exactly (quoted when they hold a quote, a comma, a line break or edge spaces). Read back by parseCsv. */
export function plainCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) || v !== v.trim() ? `"${v.replace(/"/g, '""')}"` : v);
  const line = (r: readonly string[]) => headers.map((_, i) => cell(r[i] ?? "")).join(",");
  return [line(headers), ...rows.map(line)].join("\r\n") + "\r\n";
}

/** The file name a saved table gets (`file.client_list` -> `client_list.csv`). */
const csvName = (name: string) => `${name.replace(/^file\./, "")}.csv`;

export const extractExecutor: BlockExecutor<ExtractBlock> = {
  async run(_tx, _ctx, block, scope) {
    const f = await scope.file(block.from); // the guarded read: only the name the block declares
    if (!f) return failed(T.noFile(block.from));
    const t = readTable(block.from, f);
    if (!t.ok) return failed(t.note);
    const { headers, rows } = t.sheet;
    if (isSessionFileName(block.as)) {
      if (!scope.putFile) return failed(T.noFile(block.as));
      await scope.putFile(block.as, csvName(block.as), "text/csv", Buffer.from(plainCsv(headers, rows), "utf8"));
      return { kind: "ended", outcome: "done", note: T.extractedTable(rows.length, headers.length) };
    }
    if (rows.length !== 1 || headers.length !== 1) return failed(T.extractOneValue(block.as));
    // The label is the NAME's (a header could itself be a value, R2); the vault checks the value by its name.
    await scope.put(block.as, labelOfName(block.as), rows[0]![0]!);
    return { kind: "ended", outcome: "done", note: T.extractedValue };
  },
};
