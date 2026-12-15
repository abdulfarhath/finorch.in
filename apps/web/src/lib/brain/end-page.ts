/**
 * Live run 7 (wiki-open-l2): the run opened the right Wikipedia article, but the brain's done line was "The task ended.
 * Check your Wikipedia tab for the article.": it had no name for the page. The run loop notes the page its tab shows
 * when the run ends (its host and its main heading, both public page facts, never a value the user typed), and the
 * brain's done sentence names it ("I opened the Charminar article on Wikipedia").
 *
 * In memory, same process (the done event runs through `later()` in the process that ended the run, as `liveSnap` in
 * load.ts). Not kept in the DB: page text in a run row stays the step names only. A restart forgets it (the sentence then
 * names no page). The heading is page text: the brain reads it in <page_data> (untrusted), passed through `blind`.
 */
import type { Snapshot } from "@orchesh/snapshot";

export type EndPage = { host: string; heading?: string };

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
    last = words(decodeURIComponent((snap?.url_path ?? "").split(/[?#]/)[0]!.split("/").filter(Boolean).at(-1) ?? "").replace(/_/g, " "));
  } catch { /* a bad %-escape: no address match */ }
  const byPath = last ? heads.find((e) => words(e.label!) === last) : undefined;
  const pick = byPath ?? heads.find((e) => !e.off) ?? heads[0];
  const heading = pick?.label?.replace(/\s+/g, " ").trim().slice(0, HEADING_MAX);
  return { host, ...(heading ? { heading } : {}) };
}

/** The run loop: the page the run ended on (null: nothing known). */
export function noteEndPage(runId: string, page: EndPage | null): void {
  if (!page) return;
  pages.set(runId, page);
  if (pages.size > KEEP) for (const k of [...pages.keys()].slice(0, KEEP / 2)) pages.delete(k);
}

/** The brain's loader: the page this run ended on, if this process saw it end. */
export const endPageFor = (runId: string): EndPage | undefined => pages.get(runId);
