/**
 * Feature #7: the page loop of an extraction. Code only (no AI): read a page with the map, collect its rows, click the
 * next-page control while it is enabled, stop on a repeated page, the page limit, the row limit or a failed click.
 * The rows are values (R2): they stay in the returned object; nothing here logs or throws a cell value.
 */
import { EXTRACT_LIMITS, PortLost, type ExtractPort, type ExtractionMap } from "@orchesh/shared";

export interface ExtractOutcome {
  rows: string[][];
  pages: number;
  /** Rows were dropped: the total limit, or one page was cut at the per-page limit. */
  cut: boolean;
  /** Mapped headers the page did not have (the map needs a repair). */
  missing: string[];
  stop: "end" | "repeat" | "max_pages" | "limit" | "first_page" | "no_source" | "next_failed" | "bad_map" | "read_failed"
    /** The page did not answer (no reply, timeout, socket dropped): retry later; says nothing about the page. */
    | "lost"
    /** The run was paused or stopped (`alive()` false): the extraction ends with no result. */
    | "stopped";
}

/** Reads after a successful next click before the page is called "the same": the new page may still be loading. */
export const SETTLE_TRIES = 8;
const sleep = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export async function runExtract(
  port: ExtractPort,
  map: ExtractionMap,
  o?: { onPage?: (n: number, rows: number, pageKey: string) => void; /** False = the run was paused or stopped: the loop ends as "stopped". */ alive?: () => Promise<boolean>; /** Read one page and never press next (prepare mode: no acts); a next page left is stop "first_page". */ firstPageOnly?: boolean; /** Wait between re-reads after a next click (default 500 ms; tests pass 0). */ settleMs?: number },
): Promise<ExtractOutcome> {
  const settleMs = o?.settleMs ?? 500;
  const rows: string[][] = [];
  const seen = new Set<string>();
  const missing = new Set<string>();
  let pages = 0;
  let cut = false;
  const done = (stop: ExtractOutcome["stop"]): ExtractOutcome => ({ rows, pages, cut, missing: [...missing], stop });

  let lastKey: string | undefined;
  let afterNext = false;
  for (;;) {
    if (o?.alive && !(await o.alive())) return done("stopped");
    // After a next click the old page may still be shown (or the new one is loading): re-read until the page differs.
    const tries = afterNext ? SETTLE_TRIES : 1;
    let r: Awaited<ReturnType<ExtractPort["read"]>> | undefined;
    let failed: ExtractOutcome["stop"] | undefined;
    for (let t = 0; t < tries; t++) {
      if (t > 0) await sleep(settleMs);
      failed = undefined;
      try {
        r = await port.read(map);
      } catch (e) {
        r = undefined;
        if (e instanceof PortLost) return done("lost");
        failed = "read_failed"; // the error text is dropped: it could carry page content
        continue;
      }
      for (const m of r.missing) missing.add(m);
      if (!r.ok) { failed = r.error ?? "read_failed"; continue; }
      if (!afterNext || r.page_key !== lastKey) break;
    }
    if (failed) return done(failed);
    if (!r || !r.ok) return done("read_failed");
    if (seen.has(r.page_key)) return done("repeat");
    lastKey = r.page_key;
    seen.add(r.page_key);
    pages++;
    if (r.cut) cut = true;
    const room = EXTRACT_LIMITS.rowsTotal - rows.length;
    if (r.rows.length > room) {
      for (const row of r.rows.slice(0, room)) rows.push(row);
      cut = true;
      o?.onPage?.(pages, rows.length, r.page_key);
      return done("limit");
    }
    for (const row of r.rows) rows.push(row);
    o?.onPage?.(pages, rows.length, r.page_key);

    if (!map.pagination || r.next !== "enabled") return done("end");
    if (o?.firstPageOnly) return done("first_page");
    if (pages >= map.pagination.max_pages) return done("max_pages");
    if (o?.alive && !(await o.alive())) return done("stopped");
    let clicked = false;
    try {
      clicked = await port.next(map);
    } catch (e) {
      if (e instanceof PortLost) return done("lost");
      clicked = false;
    }
    if (!clicked) return done("next_failed");
    afterNext = true;
  }
}
