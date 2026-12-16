/**
 * Feature #7 (D-ext1): ONE extraction, shared by the learning run (training.ts) and the replay (loop.ts).
 *
 *   scan (labels, headers, shapes: R3)  ->  map (AI on a new task; code `fitMap`, else a labels-only AI repair on replay)
 *   -> read every page with the map (code only, R2)  ->  validate  ->  write CSV / XLSX  ->  store the file.
 *
 * No value passes through here except inside `runExtract`'s rows, which go straight to validate + the writer. The
 * returned object and the card hold names, counts and file ids only. Each AI call runs in its own short db tx
 * (`i.db`); no tx is held across a port round trip (loop.ts data-loss rule).
 */
import { AiError, scrubPageText, type CallCtx } from "@orchesh/ai-proxy";
import { EXTRACT_LIMITS, EXTRACT_TERMS, PortLost, type ExtractFormat, type ExtractionMap, type ExtractPort, type PageStructure } from "@orchesh/shared";
import type { Tx } from "@orchesh/db";
import type { TemplateCardValue } from "@/components/templates/parse";
import { runTokenCap } from "../engine/explorer";
import { runExtract, type ExtractOutcome } from "./driver";
import { extractFileStore } from "./file-store";
import { fitMap, mapFromStructure, realMapAsk, repairMap, type MapAsk } from "./map-ai";
import { parseDate, parseNumber, parsePercent, problemLines, validateRows } from "./validate";
import { EXTRACT_MIME, fileName, toCsv, toXlsx } from "./write";

export { extractFileStore, setExtractFileStore } from "./file-store";

export interface ExtractIn {
  port: ExtractPort;
  /** One short transaction as the run's owner (RLS). Used only around an AI call. */
  db: <T>(fn: (t: Tx) => Promise<T>) => Promise<T>;
  userId: string;
  runId: string;
  /** The run's work session; null when it has none (the ai_usage row then has no session). */
  sessionId: string | null;
  /** False = the run was paused or stopped: the extraction ends as "stopped" with no file and no card. */
  alive?: () => Promise<boolean>;
  /**
   * Read-only (prepare mode: no acts, and the next-page click is one): only the first page is read and the next-page
   * control is never pressed. If the page offers a next page, the owner is told the file is partial.
   */
  firstPageOnly?: boolean;
  /** Read-only run (prepare mode): its result is thrown away, so no AI repair is asked; a map the code cannot fit is "no_source". */
  noRepair?: boolean;
  /**
   * Data-loss guard (W6) for a retry after a lost connection: the caller keeps this object between attempts of the same
   * step (and saves it). The first page's key of the first attempt is set here. A later attempt whose first read has
   * another key started on a later page (a next click had already happened): the file gets the "starts later" problem.
   */
  progress?: { firstKey?: string; /** The source `firstKey` belongs to (`sourceIdOf`); another source starts clean. */ source?: string };
  /** Learning run: refuse (no read, no file) a map whose source was already copied in this run. Asked after the map is made. */
  refuse?: (map: ExtractionMap) => boolean;
  /** The order (PII-masked before any prompt) or the skill's goal. */
  goal: string;
  /** Replay: the saved map. Absent = a learning run (the AI makes the map). */
  map?: ExtractionMap;
  /** Learning run only: the explorer's short reason, and a file format when one was named (else the map model picks from the goal). */
  ask?: { reason: string; format?: ExtractFormat };
  /** Test seam: the model call. Default: `realMapAsk` (ai-proxy `call()`, one ai_usage row each, R11). */
  mapAsk?: (ctx: CallCtx) => MapAsk;
  now?: Date;
}

/** `lost`: the page did not answer (timeout, socket dropped): retry, never a verdict on the page. `stopped`: paused or stopped. */
export type ExtractFail = "duplicate" | "no_page" | "no_source" | "map_failed" | "read_failed" | "lost" | "stopped";
export type ExtractResult =
  | {
    ok: true; map: ExtractionMap;
    /** The saved map did not fit and was changed (the caller saves the new one). */
    repaired: boolean;
    /** Who made the change: "code" (fitMap: same headers, any order or place; zero AI turns) or "ai" (a labels-only repair). */
    by?: "code" | "ai";
    fileId: string; fileName: string; rows: number; pages: number;
    /** Problem count, and the owner's lines (no value). */
    problems: number; lines: string[];
    /** The card shows the read values to the owner (`answerOf`): a fact the order asked for was told. */
    answered?: true;
    card: TemplateCardValue;
  }
  | { ok: false; why: ExtractFail; aiError?: AiError;
    /** Live run 12: what the map saw, for the server log (counts and code words; the map model's own "none" reason scrubbed). */
    seen?: string };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/**
 * Did the map change in what it reads: kind, headers, columns, next control, the table's place (index) and, when the
 * saved map has a caption, the caption. A caption the saved map never had is not a change.
 */
const reads = (m: ExtractionMap, ref: ExtractionMap) => ({
  k: m.source.kind, h: m.source.headers, c: m.columns, p: m.pagination, i: m.source.index, cap: ref.source.caption ? m.source.caption : undefined,
});
const changed = (m: ExtractionMap, old: ExtractionMap) => !same(reads(m, old), reads(old, old));

/** The model call in its own tx. An AiError is returned (not thrown) so the tx commits its ai_usage rows. */
async function asked<T>(i: ExtractIn, fn: (ask: MapAsk) => Promise<T>): Promise<T | AiError> {
  return i.db(async (t) => {
    // A test ask (`mapAsk`) makes no call(): the user's token cap is read only for the real one.
    const ctx: CallCtx = { tx: t, userId: i.userId, runId: i.runId, sessionId: i.sessionId, ...(i.mapAsk ? {} : { runTokenCap: await runTokenCap(t, i.userId) }) };
    try {
      return await fn((i.mapAsk ?? realMapAsk)(ctx));
    } catch (e) {
      if (e instanceof AiError) return e;
      throw e;
    }
  });
}

type Got = { map: ExtractionMap; repaired: boolean; by?: "code" | "ai" } | { fail: ExtractFail; aiError?: AiError; none?: string };

/**
 * Live run 12 (weather-hyderabad): an EXTRACT that found nothing left no trace in the server log, so the report could not say
 * why. One line: the sources the map saw (count against the cap, by kind), the controls, and the map model's "none" reason
 * (model words over labels only, scrubbed like any page text, cut short). Never a cell value (R2).
 */
export function seenOf(s: PageStructure, none?: string): string {
  const kinds = new Map<string, number>();
  for (const x of s.sources) { const k = x.tiles ? "tiles" : x.kind; kinds.set(k, (kinds.get(k) ?? 0) + 1); }
  const by = [...kinds.entries()].map(([k, n]) => `${k} ${n}`).join(", ");
  const why = none ? `; map: none (${scrubPageText(none.replace(/\s+/g, " ")).text.slice(0, 100)})` : "";
  return `sources ${s.sources.length}/${EXTRACT_LIMITS.sources}${by ? ` (${by})` : ""}, controls ${s.controls.length}/${EXTRACT_LIMITS.controls}${why}`;
}

/** The map for this page: the AI's (learning), the saved one fitted by code, or repaired from labels only. */
async function mapFor(i: ExtractIn, scan: PageStructure, old: ExtractionMap | undefined): Promise<Got> {
  if (!old) {
    const r = await asked(i, (ask) => mapFromStructure(ask, `${i.goal}\n${i.ask?.reason ?? ""}`.trim(), scan, i.ask?.format));
    if (r instanceof AiError) return { fail: "map_failed", aiError: r };
    return r.map ? { map: r.map, repaired: false } : { fail: "map_failed", ...(r.why ? { none: r.why } : {}) };
  }
  const fit = fitMap(old, scan);
  if (fit.ok) return changed(fit.map, old) ? { map: fit.map, repaired: true, by: "code" } : { map: old, repaired: false };
  if (i.noRepair) return { fail: "no_source" };
  const r = await asked(i, (ask) => repairMap(ask, i.goal, old, scan));
  if (r instanceof AiError) return { fail: "map_failed", aiError: r };
  return r.map ? { map: r.map, repaired: changed(r.map, old), by: "ai" } : { fail: "map_failed" };
}

const lostOf = (o: ExtractOutcome): "lost" | "stopped" | undefined => (o.stop === "lost" || o.stop === "stopped" ? o.stop : undefined);

const STOP_NOTE: Partial<Record<ExtractOutcome["stop"], string>> = {
  first_page: EXTRACT_TERMS.firstPage, next_failed: EXTRACT_TERMS.nextFailed, max_pages: EXTRACT_TERMS.maxPages, limit: EXTRACT_TERMS.limit,
};

/**
 * A source's identity across reads of one step: kind and headers, both set by code from the page (checkMap / fitMap).
 * Not the caption (the AI may drop or reword it when a learning retry makes the map again; a pager caption changes per
 * page) and not the place. Labels only.
 */
export const sourceIdOf = (m: ExtractionMap) => `${m.source.kind}|${m.source.headers.join("\u0001")}`;

/** At most this many values are shown on the card itself (a fact, a few counts); a bigger read is the file only. */
export const ANSWER_MAX = 8;
/** The longest single answer value shown on the card (one column read: a lead paragraph, a summary line). */
export const ANSWER_TEXT_MAX = 600;
/**
 * Run 3 ("githb react repo how many stars"): ONE row read (a fact, a field set) is shown on the card for the owner, each value
 * (run 4: or the one row `pickedRow` chose for "who owes the most" out of many)
 * beside its page label, so "tell me the number" gets the number. The values sit in `extract.answer`, which only the owner's
 * card renders: the card's one line for the brain (`cardLine`) reads `markdown` only, so no value reaches a model (R2).
 */
export function answerOf(map: ExtractionMap, rows: readonly (readonly string[])[]): { label: string; value: string }[] | undefined {
  if (map.columns.length > ANSWER_MAX) return undefined;
  // Live run 11 (shop-search, "the names of the first 3 products"): `first` with a count shows that many rows in page order, one
  // value each, numbered (one column read; several columns stay one row).
  const n = map.pick?.want === "first" && map.columns.length === 1 ? Math.min(map.pick.count ?? 1, ANSWER_MAX) : 1;
  if (n > 1) {
    const got = rows.map((r) => (r[0] ?? "").trim().slice(0, 200)).filter((v) => v !== "").slice(0, n).map((value, i) => ({ label: String(i + 1), value }));
    return got.length ? got : undefined;
  }
  const row = map.pick ? pickedRow(map, rows) : rows.length === 1 ? rows[0] : undefined;
  if (!row) return undefined;
  // Live run 6: one asked text (an article's lead paragraph) is shown whole up to ANSWER_TEXT_MAX; several values stay short.
  const cut = map.columns.length === 1 ? ANSWER_TEXT_MAX : 200;
  const got = map.columns.map((c, i) => ({ label: c.header.slice(0, 120), value: (row[i] ?? "").trim().slice(0, cut) })).filter((a) => a.value !== "");
  return got.length ? got : undefined;
}

/** A cell as a comparable key by its column's type (number, money, percent, ISO date), or undefined when it is not one. */
function sortKey(type: ExtractionMap["columns"][number]["type"], raw: string): number | undefined {
  const s = raw.trim();
  if (s === "") return undefined;
  if (type === "percent") return parsePercent(s);
  if (type === "date") {
    const iso = parseDate(s);
    // Live run 6: a year alone ("2011" in a population-by-year table) is a date column's cell too.
    return iso ? Date.parse(`${iso}T00:00:00Z`) : /^\d{4}$/.test(s) ? Date.parse(`${s}-01-01T00:00:00Z`) : undefined;
  }
  // number, money, and a text / id column the model typed loosely: a cell that reads as a number compares as one.
  return parseNumber(s);
}

/**
 * Live run 4 ("who owes the most", "sabse zyada due kiska"): CODE picks the row with the highest (`max`) or lowest (`min`)
 * value of `map.pick.header` from every row read. The model named only the column (a page label, R3); no value ever
 * reaches a prompt (R2). Undefined when no cell of that column reads as a number or a date. A tie keeps the first row in
 * page order (the card says which row it is, the file holds them all).
 * Live run 6 ("tell me its first meaning" on a dictionary site read 2 rows; nothing was on the card): `first` picks the first row
 * in page order whose cell of that column is not empty.
 */
export function pickedRow(map: ExtractionMap, rows: readonly (readonly string[])[]): readonly string[] | undefined {
  const pick = map.pick;
  if (!pick) return undefined;
  const at = map.columns.findIndex((c) => c.header === pick.header);
  if (at < 0) return undefined;
  if (pick.want === "first") return rows.find((row) => (row[at] ?? "").trim() !== "");
  const type = map.columns[at]!.type;
  let best: { row: readonly string[]; key: number } | undefined;
  for (const row of rows) {
    const key = sortKey(type, row[at] ?? "");
    if (key === undefined) continue;
    if (!best || (pick.want === "max" ? key > best.key : key < best.key)) best = { row, key };
  }
  return best?.row;
}

export async function extractOnce(i: ExtractIn): Promise<ExtractResult> {
  try {
    return await extractRun(i);
  } catch (e) {
    if (e instanceof PortLost) return { ok: false, why: "lost" };
    throw e;
  }
}

async function extractRun(i: ExtractIn): Promise<ExtractResult> {
  if (i.alive && !(await i.alive())) return { ok: false, why: "stopped" };
  let scan = await i.port.scan();
  if (!scan) return { ok: false, why: "no_page" };
  let got = await mapFor(i, scan, i.map);
  // Replay: no table like the saved one is "no source" (the AI could not repair it); a learning run's failure is "no map".
  if ("fail" in got) return { ok: false, why: i.map && !got.aiError ? "no_source" : got.fail, ...(got.aiError ? { aiError: got.aiError } : {}), seen: seenOf(scan, got.none) };

  // The same source of the same page again (a looping explorer) would write the same file twice.
  if (!i.map && i.refuse?.(got.map)) return { ok: false, why: "duplicate" };

  // Only the first read of this attempt is compared with the saved first key (a map repair re-reads from where the tab is).
  let late = false;
  let firstRun = true;
  const src = sourceIdOf(got.map);
  const onPage = (n: number, _rows: number, key: string) => {
    if (n !== 1 || !firstRun || !i.progress) return;
    // Round-5 LOW-1: a saved first key of ANOTHER table (the explorer chose another source after a lost read) is not this one's.
    if (i.progress.firstKey === undefined || (i.progress.source !== undefined && i.progress.source !== src)) {
      i.progress.firstKey = key;
      i.progress.source = src;
    } else if (i.progress.firstKey !== key) late = true;
  };
  const run = (m: ExtractionMap) => runExtract(i.port, m, { onPage, ...(i.alive ? { alive: i.alive } : {}), ...(i.firstPageOnly ? { firstPageOnly: true } : {}) });
  let out = await run(got.map);
  firstRun = false;
  const first = lostOf(out);
  if (first) return { ok: false, why: first };
  // Replay only: the page did not give the data the map names (a header moved or went): look again and repair once.
  if (i.map && (out.stop === "no_source" || out.missing.length > 0)) {
    scan = (await i.port.scan()) ?? scan;
    const again = await mapFor(i, scan, got.map);
    if ("fail" in again) return { ok: false, why: again.fail === "map_failed" ? "no_source" : again.fail, ...(again.aiError ? { aiError: again.aiError } : {}) };
    if (changed(again.map, got.map)) {
      got = { map: again.map, repaired: true, by: got.by === "ai" || again.by === "ai" ? "ai" : "code" };
      out = await run(got.map);
    }
    const again2 = lostOf(out);
    if (again2) return { ok: false, why: again2 };
    if (out.stop === "no_source" || out.missing.length > 0) return { ok: false, why: "no_source" };
  }
  if (out.stop === "no_source") return { ok: false, why: "no_source", seen: seenOf(scan) };
  if (out.stop === "read_failed" || out.stop === "bad_map") return { ok: false, why: "read_failed", seen: seenOf(scan) };

  const map = got.map;
  // A stop before the last page (next did not open, a page repeated, max pages) is a "partial" problem the owner sees.
  const v = validateRows(map.columns, out.rows, { cut: out.cut, missing: out.missing, stop: out.stop, late });
  const bytes = map.format === "csv" ? toCsv(v) : toXlsx(v);
  const name = fileName(map.source.caption ?? "extract", map.format, i.now);
  // runId is the engine's own run (server-supplied, never from a client); extract_files.run_id is an FK that skips RLS, so it must stay that way.
  const meta = await extractFileStore().put(i.userId, {
    runId: i.runId, name, mime: EXTRACT_MIME[map.format], bytes, rows: v.summary.rows, problems: v.problems.length + v.problems_more,
  });
  const lines = problemLines(v.problems, 8, v.problems_more);
  // M3: the saved caption and the table read now differ: the owner is told (page labels only, scrubbed like any prompt text).
  const was = i.map?.source.caption;
  const now = map.source.caption;
  const renamed = was && now && was.toLowerCase().replace(/\s+/g, " ").trim() !== now.toLowerCase().replace(/\s+/g, " ").trim()
    ? EXTRACT_TERMS.captionChanged(scrubPageText(was).text.slice(0, 60), scrubPageText(now).text.slice(0, 60)) : undefined;
  const notes = [got.repaired ? EXTRACT_TERMS.repaired : undefined, renamed, STOP_NOTE[out.stop]].filter((x): x is string => !!x);
  const answer = answerOf(map, out.rows);
  const markdown = [
    ...(answer ? [map.pick ? EXTRACT_TERMS.answerPick(scrubPageText(map.pick.header).text.slice(0, 60), map.pick.want) : EXTRACT_TERMS.answer] : []),
    EXTRACT_TERMS.done(v.summary.rows, out.pages, name),
    ...notes,
    lines.length ? [EXTRACT_TERMS.problems, ...lines.map((l) => `- ${l}`)].join("\n") : EXTRACT_TERMS.checked,
  ].join("\n\n").slice(0, 1200);
  return {
    ok: true, map, repaired: got.repaired, ...(got.by ? { by: got.by } : {}), fileId: meta.id, fileName: name, rows: v.summary.rows, pages: out.pages,
    problems: meta.problems, lines, ...(answer ? { answered: true } : {}),
    card: { t: "text", v: 1, data: { markdown, extract: { fileId: meta.id, ...(answer ? { answer } : {}) } } },
  };
}
