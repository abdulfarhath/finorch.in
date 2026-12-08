// Feature #7 (D-ext1): DATA EXTRACTION in the page. The service worker asks (frame `extract` from the server), this
// content script answers with the page's STRUCTURE (labels, headers, shapes: R3), the CELL VALUES of the mapped source
// (code only: R2, they go to the server's code and nowhere else) or clicks the map's next-page control.
// No value, header or page text is logged or put in an error text.
import { type PageStructure, type ReadResult, zExtractionMap } from "@orchesh/shared";
import { findNext, readSource, scanStructure, urlPattern, type DomLike } from "@orchesh/snapshot";
import { z } from "zod";
import { whenQuiet } from "./settle.ts";
import { isHidden } from "./snapshot.ts";

const zExtractRequest = z.discriminatedUnion("type", [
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

const TYPES = new Set(["extract_scan", "extract_read", "extract_next"]);

/** Runs one request on the live page. The page is first given a moment to go quiet (it may still be drawing). */
async function run(req: ExtractRequest): Promise<{ reply: ExtractReply; after?: () => void }> {
  await whenQuiet();
  const root = document.body as unknown as DomLike;
  if (req.type === "extract_scan") return { reply: { ok: true, structure: scanStructure(root, { url_path: urlPattern(location.href), isHidden }) } };
  if (req.type === "extract_read") return { reply: { ok: true, result: readSource(root, req.map, { isHidden }) } };
  // Next page: only the control the map names, only when enabled and not a gate control (findNext refuses those).
  const el = findNext(root, req.map, { isHidden }) as unknown as HTMLElement | undefined;
  if (!el) return { reply: { ok: true, clicked: false } };
  // The reply goes out BEFORE the click: a link that navigates tears this page down and would lose the reply. The caller
  // (extract driver) re-reads until the new page shows, so nothing waits here after the click.
  // shortcut: a plain element.click() (untrusted event), not a CDP click — upgrade: the executor's trusted click for sites that ignore synthetic clicks
  return { reply: { ok: true, clicked: true }, after: () => el.click() };
}

/** Runtime message handler for `extract_*` from the service worker. Other messages are ignored. */
export function onExtractMessage(
  msg: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (r: ExtractReply) => void,
): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  const type = (msg as { type?: unknown } | null)?.type;
  if (typeof type !== "string" || !TYPES.has(type)) return false;
  const req = zExtractRequest.safeParse(msg);
  if (!req.success) return sendResponse({ ok: false, error: "bad_request" }), false;
  void run(req.data).then(
    ({ reply, after }) => {
      sendResponse(reply);
      if (after) setTimeout(after, 0);
    },
    () => sendResponse({ ok: false, error: "read_failed" }), // no error text: it could quote page content
  );
  return true; // async reply
}
