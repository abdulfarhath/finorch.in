/**
 * Live run 12 (article-open-l3 "wiki charminar"): the explorer typed the search with Enter on an encyclopedia site's Main Page. The trusted
 * Enter submitted the form and the page navigated to the article BEFORE the content script's reply got out: Chrome closed the
 * message channel, `chrome.tabs.sendMessage` threw, and the worker answered `no_page` ("the act did not run"). The server
 * counted a failed try and saved no step, so every DONE on the open article was refused ("no step was done yet") and, at the
 * third try, the owner was handed a step that was already done.
 *
 * A reply lost because the page went away WHILE acting is not a page that was never there. Chrome says which it was:
 * "Could not establish connection. Receiving end does not exist." = the act never reached a page (no content script: the act
 * did not run, `no_page` as before); "... message port/channel closed before a response ..." or "... back/forward cache ..." =
 * the act was delivered and the page unloaded. The second counts as landed only when the tab really left that page (its
 * address changed, or it is loading now): the snapshot that follows then decides, exactly as for an act that answered in time.
 * Pure (the error and the tab facts are passed in); act-reply.test.ts.
 */

/** Chrome's words for a channel closed after the message was delivered (the page unloaded, or went into the bfcache). */
const CLOSED_AFTER_DELIVERY = /message (?:port|channel) (?:is )?closed|back\/forward cache/i;

export interface TabFacts { url?: string; status?: string }

/** True: the act reached the page and the page went away while it acted (a submit, a link). The worker then reports no failure. */
export function landedThenLeft(err: unknown, before: TabFacts | null, after: TabFacts | null): boolean {
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (!CLOSED_AFTER_DELIVERY.test(msg)) return false;
  if (!after) return false; // the tab is gone: no page to read the effect on
  if (after.status === "loading") return true;
  return !!before?.url && !!after.url && before.url !== after.url;
}
