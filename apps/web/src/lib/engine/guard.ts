/**
 * M3 C3 + C5: pure parts of two training loop guards (engine/training.ts uses them).
 * C3 never silent: the B1 loading wait (a page with too few controls gets no AI call) is counted in the durable
 * training state, so a socket reconnect cannot restart it forever; at its end a page with 0 controls posts a card
 * with buttons. C5: a repeated act that changed the page is told to the explorer as WORKED, and one STUCK right
 * after that note is sent back once before the human step.
 * PRIVACY: counts, intents and fixed words only; no page text, no value.
 */
import { SUBMIT_ANSWERED_FACT } from "./submit-answer";
import { scanGates, type Snapshot } from "@orchesh/snapshot";
import type { TemplateCardValue } from "@/components/templates/parse";

/**
 * B1 decision for one fresh snapshot. `waits`: loading waits already done (durable). `loadedSig`: the page the full
 * wait already ran on. "go": act on it; "wait": look again after the next back-off; "cant_read": the wait is over and
 * the page shows no control (C3 card); "few_ok": the wait is over and the page has a control or so (the AI may act).
 * `gate`: the page shows a gate (a Submit page with one button): it has loaded. Training opens such a gate before its
 * wait; replay and the self-heal must not take it for a loading page (D-integ-free-nohost). `doc`: the extension says the
 * tab shows a raw document (JSON, plain text): it has loaded too.
 */
export function loadDecision(x: { waits: number | undefined; controls: number; loadedSig?: string; sig: string; max: number; min?: number; gate?: boolean; doc?: boolean }):
  "go" | "wait" | "cant_read" | "few_ok" {
  // `doc` (live run 5, a form echo service): the tab shows a JSON / text document the browser draws itself. It has no controls and
  // never loads further: waiting ~40 s and then "I can't read this page yet" stalled a finished submit.
  if (x.gate || x.doc || x.controls >= (x.min ?? 2) || x.loadedSig === x.sig) return "go";
  if ((x.waits ?? 0) < x.max) return "wait";
  return x.controls ? "few_ok" : "cant_read";
}

/**
 * Live runs 5 and 6 (shop-shoes, L1): the site answered the browser with an error document ("Oops! Something went wrong",
 * no control at all) and the run waited ~40 s, then said "I can't read this page yet. Open or reload it", as if the page
 * were still loading. A main document with an HTTP error status (4xx / 5xx, from the extension's navigation entry: a code
 * fact, no page text) and no control has loaded: it is the site's refusal or failure. After a short wait (the first few
 * looks, so a page that draws itself after an error status still gets its chance), the run says so plainly and stops.
 */
export const SITE_ERROR_WAITS = 4;
export function siteErrorStop(x: { status: number | undefined; controls: number; waits: number | undefined; errorPage?: boolean }): boolean {
  // `errorPage` (siteErrorPageOf): the page holds only a site's own error sentence ("Oops! Something went wrong"), whatever
  // its status: a 200 answer with that page is the same refusal, and it never loads further either.
  return ((x.status !== undefined && x.status >= 400) || x.errorPage === true) && x.controls === 0 && (x.waits ?? 0) >= SITE_ERROR_WAITS;
}
/**
 * Live run 7 (shop-search-l1): a bot check's "please wait, your request is being verified" page (site-block.ts verifyingPageOf)
 * may pass by itself, so it gets this many load looks (~16 s: 0.25 + 0.5 + 1 + 2 + 4 + 8) before it counts as the site refusing
 * this browser; then the run says so and stops, never "I can't read this page yet".
 */
export const VERIFY_WAITS = 6;
export const verifyWallStop = (x: { verifying: boolean; controls: number; waits: number | undefined }): boolean =>
  x.verifying && x.controls === 0 && (x.waits ?? 0) >= VERIFY_WAITS;
/** Plain words for the user (`site` is a host name): what the site answered, that FINORCH does not get round it. */
export function siteErrorMessage(site: string, status: number | undefined): string {
  if (status === undefined || status < 400) return `${site} answered with its own error page: it shows only an error message and nothing to work on, so this run stopped here. Try again later, or open the site yourself.`;
  const said = status === 403 || status === 401 ? "it refused this browser" : status === 429 ? "it says there are too many requests" : status >= 500 ? "the site reports a fault on its side" : "the page is not there";
  return `${site} answered with an error page (HTTP ${status}): ${said}. The page shows nothing to work on, so this run stopped here. Try again later, or open the site yourself.`;
}

/**
 * Live run 6 (docs-three-pages): the server refused every snapshot of a page (it broke the frame schema) and nothing asked
 * again, so the run waited with no word. `n`: refused frames in a row. The first is looked at once more; the second stops.
 */
export const snapRefusedNext = (n: number): "again" | "stop" => (n < 2 ? "again" : "stop");
export const SNAP_REFUSED_MESSAGE = "I could not read this page: what the browser sent me about it was not usable, twice. Reload the page in the site tab and press done, or do this step yourself.";

/**
 * B1 loading wait (code only, value-blind): a page with fewer actionable elements than this is taken as still
 * loading (a chat app's "End-to-end encrypted" screen has none). No AI call: a fresh settled snapshot after each wait.
 * D-fixg: replay and the self-heal use the same numbers as training (they used to act on the empty page).
 */
export const LOAD_MIN_CONTROLS = 2;
/**
 * B1: the waits between those snapshots (ms, ~40 s in all; each is one `do WAIT`, max 10 s per frame). B3: the
 * extension now waits for the page to be ready itself, so the first looks come sooner (a page that loads in under a
 * second is not left waiting 2 s) while the total stays. C3 (fast replay): the extension's wait now ends at 0.8 s after an act
 * and 3 s after a navigation (page/ready.ts), so the server's looks start at 250 ms and double; the total (~40 s) is kept
 * (an empty or still-loading page is waited on as long as before: D-fixg loadWait).
 */
export const LOAD_BACKOFF_MS = [250, 500, 1_000, 2_000, 4_000, 8_000, 8_000, 8_000, 8_000];
const ACTIONABLE = new Set<string>(["textbox", "combobox", "checkbox", "radio", "file", "button", "tab", "link"]);
/** Elements the user (or the AI) could act on: the B1 loading test counts these, never page text. A draggable item counts (live run 4: a drag page has no other control). */
export const actionableCount = (s: Pick<Snapshot, "els">) => s.els.reduce((n, e) => n + (ACTIONABLE.has(e.role) || e.drag ? 1 : 0), 0);
/** The page shows a gate (captcha, OTP, Submit, payment ...): it has loaded, whatever its control count (loadDecision). */
export const showsGate = (s: Snapshot) => scanGates(s).gates.length > 0;

/**
 * The final check's question (training DONE). Live run 5: on a raw JSON / text document (a form echo service's answer after a
 * Submit) the table has no row and the screenshot hides every word, so the check had nothing to judge by. A code fact (no
 * page text, no value) says what the tab is.
 */
export function finalIntent(goal: string, rawDoc?: boolean, dropped?: boolean, answered?: boolean): string {
  const base = `The whole task is finished: ${goal.slice(0, 300)}`;
  const facts = [
    rawDoc ? "Code fact: the tab now shows a plain JSON / text document the site sent back, so its words are hidden from you; a page the site returns after a Submit is how such a site answers." : "",
    dropped ? DROP_FACT : "",
    answered ? SUBMIT_ANSWERED_FACT : "", // live run 9 (form site): the same page answered the Submit with text hidden from the check
  ].filter(Boolean);
  return facts.length ? `${base} (${facts.join(" ")})` : base;
}

/**
 * Live run 7 (drag-drop-l2, main 9ba4593): the drop worked (the tab showed column A "B"), the explorer answered DONE as told, and
 * the final check refused it 3 times: "the box labels are hidden, so the page can't show whether they swapped" (the items'
 * one-letter text is value-blind page text). The extension answers a DRAG ok only when the drop changed the items or the page
 * (execute.ts drag: dropMark / pageReacted), so code states that fact to the check, as it does for a raw document.
 */
export const DROP_FACT = "Code fact: the last step was a DRAG, and the browser saw the dragged items change at the drop (the extension checks this itself). The items' own text is hidden from you on purpose, so the table cannot show what moved: hidden item labels are no reason for unsure; judge the drag by this fact.";

export const CANT_READ = "I can't read this page yet.";

/** C3: the chat card at the end of the loading wait: plain words and [I opened it] / [try again] (text card `pageLoad`). */
export function cantReadCard(runId: string) {
  return {
    t: "text" as const, v: 1 as const,
    data: {
      // Calm chat (owner, 15 Dec 2026): one line; the two buttons say the rest.
      markdown: `${CANT_READ} Open or reload it in the site tab.`,
      pageLoad: { runId },
    },
  } satisfies TemplateCardValue;
}

/**
 * C5: the note for a repeated act that was NOT sent again. `d`: what the act changed (new elements, a new page);
 * undefined when unknown. `worked`: the act changed the page (the explorer gets one more step before a STUCK counts).
 */
export function repeatNote(intent: string, times: number, d: { fresh: number; newPage: boolean } | undefined): { text: string; worked: boolean } {
  const act = `"${intent.slice(0, 80)}"`;
  if (d && (d.fresh > 0 || d.newPage)) {
    const what = d.newPage ? "a new page is open" : `${d.fresh} new element(s) appeared, marked "new" in the page table; what it opened, for example a chat, is open now`;
    return {
      worked: true,
      text: `${act} WORKED: the page changed after it (${what}). It was not done again because it is done. Do the NEXT step of the goal on the page as it is now.`.slice(0, 300),
    };
  }
  const again = times > 1 ? ` ${times} times` : "";
  const effect = d ? "The page did not change after it, so doing it again will not help" : "Look at the page table again";
  return { worked: false, text: `You already did ${act} on this element${again}; it was NOT done again. ${effect}. Do not repeat it: choose another action, or STUCK if nothing fits.`.slice(0, 300) };
}

/** C5: the explorer answers STUCK with no act sent since a "worked" note: send it back once. */
export const stuckGrace = (tr: { repeatWorkedAt?: number; acts: number }) => tr.repeatWorkedAt !== undefined && tr.repeatWorkedAt === tr.acts;

export const STUCK_GRACE_NOTE = "You answered STUCK, but your last action worked and the page changed. Look at the elements marked \"new\" "
  + "and do the next step of the goal. Answer STUCK again only if nothing on the page fits.";

/**
 * 9 Dec: the page is still loading (fewer than LOAD_MIN_CONTROLS actionable controls and no gate on it: a chat app's splash).
 * A replay step that failed on such a page is not evidence that the saved steps stopped working (relearn.ts ignores it).
 */
export const pageStillLoading = (s: Snapshot): boolean => actionableCount(s) < LOAD_MIN_CONTROLS && !showsGate(s);

/**
 * Did the step fail on a page that showed (almost) nothing, as the FAILURE snapshot saw it? The page the step started on
 * does not say: one control that stayed so through the whole wait (loadWait few_ok, `loadedSig`) is a loaded error page
 * ("Reload" link only), its failure is real, so that look never counts as loading.
 */
export const failedOnLoadingPage = (st: { loadedSig?: string }, failure: Snapshot | undefined): boolean =>
  !!failure && pageStillLoading(failure) && failure.page_sig !== st.loadedSig;

/**
 * One hand-over of this run that needs repair (it sets `needsRepair`). `repairWhy` says "loading" only while every such
 * hand-over of the run was a loading one: an earlier hand-over that needed repair for a real reason (`needsRepair` set and
 * no `repairWhy`) keeps the run counting toward a re-learn, whatever a later page showed.
 */
export function markRepair(st: { needsRepair?: string; repairWhy?: "page_loading" }, loading: boolean, stepId: string): void {
  const realBefore = st.needsRepair !== undefined && st.repairWhy === undefined;
  st.needsRepair = stepId;
  st.repairWhy = loading && !realBefore ? "page_loading" : undefined;
}
