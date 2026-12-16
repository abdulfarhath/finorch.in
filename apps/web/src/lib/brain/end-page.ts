/**
 * Live run 7 (article-open-l2): the run opened the right encyclopedia article, but the brain's done line was "The task ended.
 * Check your encyclopedia tab for the article.": it had no name for the page. The run loop notes the page its tab shows
 * when the run ends (its host and its main heading, both public page facts, never a value the user typed), and the
 * brain's done sentence names it ("I opened the Charminar article on an encyclopedia site").
 *
 * In memory, same process (the done event runs through `later()` in the process that ended the run, as `liveSnap` in
 * load.ts). Not kept in the DB: page text in a run row stays the step names only. A restart forgets it (the sentence then
 * names no page). The heading is page text: the brain reads it in <page_data> (untrusted), passed through `blind`.
 */
import type { Snapshot } from "@orchesh/snapshot";

/**
 * `query`: D-pop7e (live run 7, shop-search-l4 "tshirt dhundo": "I searched for the product, and the results are in the
 * site tab."): the values of the end address's query ("/products?search=tshirt" -> "tshirt"). Never sent to the brain:
 * code names one in the user's line only when it is the order's own words (context.ts endPageLine).
 */
export type EndPage = {
  host: string; heading?: string; query?: string[];
  /** Live run 9 (form site): the run's last step pressed Submit and this page answered it below the form (code's count, no page text). */
  answered?: true;
};

const QUERY_MAX = 60;
/** The non-empty values of an address's query, decoded (`+` = space), at most 3 of at most QUERY_MAX characters. Pure. */
function queryOf(urlPath: string): string[] {
  const q = urlPath.split("#")[0]!.split("?")[1];
  if (!q) return [];
  const out: string[] = [];
  for (const part of q.split("&")) {
    let v = part.split("=").slice(1).join("=");
    try { v = decodeURIComponent(v.replace(/\+/g, " ")); } catch { continue; }
    v = v.replace(/\s+/g, " ").trim();
    if (v && v.length <= QUERY_MAX && !out.includes(v)) out.push(v);
    if (out.length >= 3) break;
  }
  return out;
}

const HEADING_MAX = 120;
const KEEP = 300;
const g = globalThis as unknown as { orcheshEndPages?: Map<string, EndPage> };
const pages = (g.orcheshEndPages ??= new Map());

const words = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The page a run ended on: its host and its main heading. The main heading is the one whose words are the last part of
 * the address ("/wiki/Charminar" -> "Charminar"); else the first heading on screen; else none. Value tags (`[session.x]`)
 * and empty headings are skipped. Pure.
 */
export function endPageOf(snap: Pick<Snapshot, "url_path" | "els"> | undefined, host: string | undefined): EndPage | null {
  if (!host) return null;
  const heads = (snap?.els ?? []).filter((e) => e.role === "heading" && !!e.label?.trim() && !/\[session\.[a-z0-9_]+\]/.test(e.label));
  let last = "";
  try {
    // Live run 10 (a reference site's url.html page): a page file's extension is no word of its heading ("URL").
    last = words(decodeURIComponent((snap?.url_path ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? "").replace(/\.(?:html?|php|aspx?)$/i, "").replace(/_/g, " "));
  } catch { /* a bad %-escape: no address match */ }
  const byPath = last ? heads.find((e) => words(e.label!) === last) : undefined;
  const pick = byPath ?? heads.find((e) => !e.off) ?? heads[0];
  const heading = pick?.label?.replace(/\s+/g, " ").trim().slice(0, HEADING_MAX);
  const query = queryOf(snap?.url_path ?? "");
  return { host, ...(heading ? { heading } : {}), ...(query.length ? { query } : {}) };
}

/** Live run 9: the end page, marked when the run's last step was a Submit this page answered (submit-answer.ts). Pure. */
export const withAnswer = (p: EndPage | null, answered: boolean): EndPage | null => (p && answered ? { ...p, answered: true } : p);

/** The run loop: the page the run ended on (null: nothing known). */
export function noteEndPage(runId: string, page: EndPage | null): void {
  if (!page) return;
  pages.set(runId, page);
  if (pages.size > KEEP) for (const k of [...pages.keys()].slice(0, KEEP / 2)) pages.delete(k);
}

/** The brain's loader: the page this run ended on, if this process saw it end. */
export const endPageFor = (runId: string): EndPage | undefined => pages.get(runId);
