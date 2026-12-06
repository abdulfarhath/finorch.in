/**
 * M3 C3 + C5: pure parts of two training loop guards (engine/training.ts uses them).
 * C3 never silent: the B1 loading wait (a page with too few controls gets no AI call) is counted in the durable
 * training state, so a socket reconnect cannot restart it forever; at its end a page with 0 controls posts a card
 * with buttons. C5: a repeated act that changed the page is told to the explorer as WORKED, and one STUCK right
 * after that note is sent back once before the human step.
 * PRIVACY: counts, intents and fixed words only; no page text, no value.
 */
import type { TemplateCardValue } from "@/components/templates/parse";

/**
 * B1 decision for one fresh snapshot. `waits`: loading waits already done (durable). `loadedSig`: the page the full
 * wait already ran on. "go": act on it; "wait": look again after the next back-off; "cant_read": the wait is over and
 * the page shows no control (C3 card); "few_ok": the wait is over and the page has a control or so (the AI may act).
 */
export function loadDecision(x: { waits: number | undefined; controls: number; loadedSig?: string; sig: string; max: number; min?: number }):
  "go" | "wait" | "cant_read" | "few_ok" {
  if (x.controls >= (x.min ?? 2) || x.loadedSig === x.sig) return "go";
  if ((x.waits ?? 0) < x.max) return "wait";
  return x.controls ? "few_ok" : "cant_read";
}

export const CANT_READ = "I can't read this page yet.";

/** C3: the chat card at the end of the loading wait: plain words and [I opened it] / [try again] (text card `pageLoad`). */
export function cantReadCard(runId: string) {
  return {
    t: "text" as const, v: 1 as const,
    data: {
      markdown: `${CANT_READ} The site tab shows nothing I can use (it may still be loading, or need you first). `
        + "Open or reload the page in the site tab, then press \"I opened it\". Or press \"try again\".",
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
