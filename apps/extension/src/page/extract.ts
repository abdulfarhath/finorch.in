// Feature #7 (D-ext1): DATA EXTRACTION in the page. The service worker asks (frame `extract` from the server), this
// content script answers with the page's STRUCTURE (labels, headers, shapes: R3), the CELL VALUES of the mapped source
// (code only: R2, they go to the server's code and nowhere else) or clicks the map's next-page control.
// No value, header or page text is logged or put in an error text. The logic is in extract-run.ts (pure, no chrome.*).
import type { DomLike } from "@orchesh/snapshot";
import { whenQuiet } from "./settle.ts";
import { isHidden } from "./snapshot.ts";
import { runExtractMessage, type ExtractReply, type ExtractRequest } from "./extract-run.ts";
export type { ExtractReply, ExtractRequest } from "./extract-run.ts";
import { zExtractRequest } from "./extract-run.ts";

const TYPES = new Set(["extract_scan", "extract_read", "extract_next"]);

/** Runs one request on the live page. The page is first given a moment to go quiet (it may still be drawing). */
const run = (req: ExtractRequest) =>
  runExtractMessage(req, { root: document.body as unknown as DomLike, url: location.href, isHidden, quiet: async () => { await whenQuiet(); }, click: (el) => el.click() });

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
