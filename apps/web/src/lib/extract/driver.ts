/**
 * Feature #7: the page loop of an extraction. Code only (no AI): read a page with the map, collect its rows, click the
 * next-page control while it is enabled, stop on a repeated page, the page limit, the row limit or a failed click.
 * The rows are values (R2): they stay in the returned object; nothing here logs or throws a cell value.
 */
import { EXTRACT_LIMITS, type ExtractPort, type ExtractionMap } from "@orchesh/shared";

export interface ExtractOutcome {
  rows: string[][];
  pages: number;
  /** Rows were dropped: the total limit, or one page was cut at the per-page limit. */
  cut: boolean;
  /** Mapped headers the page did not have (the map needs a repair). */
  missing: string[];
  stop: "end" | "repeat" | "max_pages" | "limit" | "no_source" | "next_failed" | "bad_map" | "read_failed";
}

export async function runExtract(port: ExtractPort, map: ExtractionMap, o?: { onPage?: (n: number, rows: number) => void }): Promise<ExtractOutcome> {
  const rows: string[][] = [];
  const seen = new Set<string>();
  const missing = new Set<string>();
  let pages = 0;
  let cut = false;
  const done = (stop: ExtractOutcome["stop"]): ExtractOutcome => ({ rows, pages, cut, missing: [...missing], stop });

  for (;;) {
    let r;
    try {
      r = await port.read(map);
    } catch {
      return done("read_failed"); // the error text is dropped: it could carry page content
    }
    for (const m of r.missing) missing.add(m);
    if (!r.ok) return done(r.error ?? "read_failed");
    if (seen.has(r.page_key)) return done("repeat");
    seen.add(r.page_key);
    pages++;
    if (r.cut) cut = true;
    const room = EXTRACT_LIMITS.rowsTotal - rows.length;
    if (r.rows.length > room) {
      for (const row of r.rows.slice(0, room)) rows.push(row);
      cut = true;
      o?.onPage?.(pages, rows.length);
      return done("limit");
    }
    for (const row of r.rows) rows.push(row);
    o?.onPage?.(pages, rows.length);

    if (!map.pagination || r.next !== "enabled") return done("end");
    if (pages >= map.pagination.max_pages) return done("max_pages");
    let clicked = false;
    try {
      clicked = await port.next(map);
    } catch {
      clicked = false;
    }
    if (!clicked) return done("next_failed");
  }
}
