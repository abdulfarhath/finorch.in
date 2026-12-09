// Feature #7 (D-ext1): the content script's extract logic, pure (no chrome.*, no module state) so the bench runs the same
// code on a jsdom page. page/extract.ts wires it to the live page; apps/web bench wires it to a fake tab.
import { type PageStructure, type ReadResult, zExtractionMap } from "@orchesh/shared";
import { findNext, readSource, scanStructure, urlPattern, type DomLike } from "@orchesh/snapshot";
import { z } from "zod";

export const zExtractRequest = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("extract_scan") }),
  z.strictObject({ type: z.literal("extract_read"), map: zExtractionMap }),
  z.strictObject({ type: z.literal("extract_next"), map: zExtractionMap }),
]);
export type ExtractRequest = z.infer<typeof zExtractRequest>;

export type ExtractReply =
  | { ok: true; structure: PageStructure }
  | { ok: true; result: ReadResult }
  | { ok: true; clicked: boolean }
  | { ok: false; error: "bad_request" | "read_failed" };

export interface ExtractRunDeps {
  root: DomLike;
  /** The page address (only its path pattern is used). */
  url: string;
  isHidden?: (n: DomLike) => boolean | "self";
  /** Resolves when the page is quiet (it may still be drawing). Default: at once. */
  quiet?: () => Promise<void>;
  /** The click on the next-page control (default: `element.click()`). Runs AFTER the reply. */
  click?: (el: HTMLElement) => void;
}

/** One request on the page: the reply, and the click to make after the reply was sent. */
export async function runExtractMessage(req: ExtractRequest, d: ExtractRunDeps): Promise<{ reply: ExtractReply; after?: () => void }> {
  await d.quiet?.();
  const o = d.isHidden ? { isHidden: d.isHidden } : {};
  if (req.type === "extract_scan") return { reply: { ok: true, structure: scanStructure(d.root, { url_path: urlPattern(d.url), ...o }) } };
  if (req.type === "extract_read") return { reply: { ok: true, result: readSource(d.root, req.map, o) } };
  // Next page: only the control the map names, only when enabled and not a gate control (findNext refuses those).
  const el = findNext(d.root, req.map, o) as unknown as HTMLElement | undefined;
  if (!el) return { reply: { ok: true, clicked: false } };
  // The reply goes out BEFORE the click: a link that navigates tears this page down and would lose the reply. The caller
  // (extract driver) re-reads until the new page shows, so nothing waits here after the click.
  // shortcut: a plain element.click() (untrusted event), not a CDP click — upgrade: the executor's trusted click for sites that ignore synthetic clicks
  return { reply: { ok: true, clicked: true }, after: () => (d.click ?? ((e: HTMLElement) => e.click()))(el) };
}
