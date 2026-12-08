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
import { AiError, type CallCtx } from "@orchesh/ai-proxy";
import { EXTRACT_TERMS, type ExtractFormat, type ExtractionMap, type ExtractPort, type PageStructure } from "@orchesh/shared";
import type { Tx } from "@orchesh/db";
import type { TemplateCardValue } from "@/components/templates/parse";
import { runTokenCap } from "../engine/explorer";
import { runExtract, type ExtractOutcome } from "./driver";
import { extractFileStore } from "./file-store";
import { fitMap, mapFromStructure, realMapAsk, repairMap, type MapAsk } from "./map-ai";
import { problemLines, validateRows } from "./validate";
import { EXTRACT_MIME, fileName, toCsv, toXlsx } from "./write";

export { extractFileStore, setExtractFileStore } from "./file-store";

export interface ExtractIn {
  port: ExtractPort;
  /** One short transaction as the run's owner (RLS). Used only around an AI call. */
  db: <T>(fn: (t: Tx) => Promise<T>) => Promise<T>;
  userId: string;
  runId: string;
  sessionId: string;
  /** The order (PII-masked before any prompt) or the skill's goal. */
  goal: string;
  /** Replay: the saved map. Absent = a learning run (the AI makes the map). */
  map?: ExtractionMap;
  /** Learning run only: the explorer's short reason and the file format it chose. */
  ask?: { reason: string; format: ExtractFormat };
  /** Test seam: the model call. Default: `realMapAsk` (ai-proxy `call()`, one ai_usage row each, R11). */
  mapAsk?: (ctx: CallCtx) => MapAsk;
  now?: Date;
}

export type ExtractFail = "no_page" | "no_source" | "map_failed" | "read_failed";
export type ExtractResult =
  | {
    ok: true; map: ExtractionMap;
    /** The saved map did not fit and was changed (the caller saves the new one). */
    repaired: boolean;
    fileId: string; fileName: string; rows: number; pages: number;
    /** Problem count, and the owner's lines (no value). */
    problems: number; lines: string[];
    card: TemplateCardValue;
  }
  | { ok: false; why: ExtractFail; aiError?: AiError };

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Did the map change in what it reads (headers, columns, next control)? A new caption or place alone is not a repair. */
const reads = (m: ExtractionMap) => ({ k: m.source.kind, h: m.source.headers, c: m.columns, p: m.pagination });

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

type Got = { map: ExtractionMap; repaired: boolean } | { fail: ExtractFail; aiError?: AiError };

/** The map for this page: the AI's (learning), the saved one fitted by code, or repaired from labels only. */
async function mapFor(i: ExtractIn, scan: PageStructure, old: ExtractionMap | undefined): Promise<Got> {
  if (!old) {
    const r = await asked(i, (ask) => mapFromStructure(ask, `${i.goal}\n${i.ask?.reason ?? ""}`.trim(), scan, i.ask?.format ?? "xlsx"));
    if (r instanceof AiError) return { fail: "map_failed", aiError: r };
    return r.map ? { map: r.map, repaired: false } : { fail: "map_failed" };
  }
  const fit = fitMap(old, scan);
  if (fit.ok) return same(reads(fit.map), reads(old)) ? { map: old, repaired: false } : { map: fit.map, repaired: true };
  const r = await asked(i, (ask) => repairMap(ask, i.goal, old, scan));
  if (r instanceof AiError) return { fail: "map_failed", aiError: r };
  return r.map ? { map: r.map, repaired: !same(reads(r.map), reads(old)) } : { fail: "map_failed" };
}

const STOP_NOTE: Partial<Record<ExtractOutcome["stop"], string>> = {
  next_failed: EXTRACT_TERMS.nextFailed, max_pages: EXTRACT_TERMS.maxPages, limit: EXTRACT_TERMS.limit,
};

export async function extractOnce(i: ExtractIn): Promise<ExtractResult> {
  let scan = await i.port.scan();
  if (!scan) return { ok: false, why: "no_page" };
  let got = await mapFor(i, scan, i.map);
  // Replay: no table like the saved one is "no source" (the AI could not repair it); a learning run's failure is "no map".
  if ("fail" in got) return { ok: false, why: i.map && !got.aiError ? "no_source" : got.fail, ...(got.aiError ? { aiError: got.aiError } : {}) };

  let out = await runExtract(i.port, got.map);
  // Replay only: the page did not give the data the map names (a header moved or went): look again and repair once.
  if (i.map && (out.stop === "no_source" || out.missing.length > 0)) {
    scan = (await i.port.scan()) ?? scan;
    const again = await mapFor(i, scan, got.map);
    if ("fail" in again) return { ok: false, why: again.fail === "map_failed" ? "no_source" : again.fail, ...(again.aiError ? { aiError: again.aiError } : {}) };
    if (!same(reads(again.map), reads(got.map))) {
      got = { map: again.map, repaired: true };
      out = await runExtract(i.port, got.map);
    }
    if (out.stop === "no_source" || out.missing.length > 0) return { ok: false, why: "no_source" };
  }
  if (out.stop === "no_source") return { ok: false, why: "no_source" };
  if (out.stop === "read_failed" || out.stop === "bad_map") return { ok: false, why: "read_failed" };

  const map = got.map;
  // A stop before the last page (next did not open, a page repeated, max pages) is a "partial" problem the owner sees.
  const v = validateRows(map.columns, out.rows, { cut: out.cut, missing: out.missing, stop: out.stop });
  const bytes = map.format === "csv" ? toCsv(v) : toXlsx(v);
  const name = fileName(map.source.caption ?? "extract", map.format, i.now);
  // runId is the engine's own run (server-supplied, never from a client); extract_files.run_id is an FK that skips RLS, so it must stay that way.
  const meta = await extractFileStore().put(i.userId, {
    runId: i.runId, name, mime: EXTRACT_MIME[map.format], bytes, rows: v.summary.rows, problems: v.problems.length + v.problems_more,
  });
  const lines = problemLines(v.problems, 8, v.problems_more);
  const notes = [got.repaired ? EXTRACT_TERMS.repaired : undefined, STOP_NOTE[out.stop]].filter((x): x is string => !!x);
  const markdown = [
    EXTRACT_TERMS.done(v.summary.rows, out.pages, name),
    ...notes,
    lines.length ? [EXTRACT_TERMS.problems, ...lines.map((l) => `- ${l}`)].join("\n") : EXTRACT_TERMS.checked,
  ].join("\n\n").slice(0, 1200);
  return {
    ok: true, map, repaired: got.repaired, fileId: meta.id, fileName: name, rows: v.summary.rows, pages: out.pages,
    problems: meta.problems, lines,
    card: { t: "text", v: 1, data: { markdown, extract: { fileId: meta.id } } },
  };
}
