// What the live harness may press for the owner (10 Dec 2026). It stands in for the owner ONLY on these:
//   - allow a public test site the case names (site rule / side panel Allow), and start a learning run;
// and NEVER on a gate: payment, OTP, captcha, sign-in, card/PIN, signing, nor on Submit/Send/Pay/Buy/Order/Delete/Post.
// Free mode stays ON (lib/policy.ts default), so Next/Continue need no press. Anything else waits: the case then ends
// as "stuck" with the card's words in the report, which is the honest result.

/** Words on a card or button that mean an owner gate or an outward act. Any hit: the harness never presses. */
// Matched on the words only (cardWordsOnly: "add_to_cart" reads as "add to cart"); plural and -ing forms count.
const GATE_WORDS = /\b(pay|payment|upi|otp|one ?time|captcha|sign ?in|log ?in|log ?on|sign ?up|register|password|card|cvv|pin|aadhaar|dsc|evc|sign the|submit|send|post|publish|buy|order|checkout|check out|purchase|proceed|confirm|verify|verification|delete|remove|cart|bag|subscribe)(s|es|ed|ing)?\b/i;
/** Lower-case words with every non-letter as a space (underscores, quotes and dashes split words). */
const wordsOnly = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ");

/** Button labels the harness may press, exactly (lower case, trimmed). */
const SAFE_LABELS = new Set(["allow", "yes, allow always", "allow, save rule", "allow site", "start learning", "start run", "run"]);

export interface CardButton {
  /** The button's visible words. */
  label: string;
  /** All words of the card the button sits in. */
  cardText: string;
}

/** True only when the harness may press this button for the owner. */
export function mayPress(b: CardButton, caseHosts: string[]): boolean {
  const label = b.label.trim().toLowerCase().replace(/\s+/g, " ");
  if (!SAFE_LABELS.has(label)) return false;
  if (GATE_WORDS.test(wordsOnly(b.cardText))) return false;
  // An allow press is only for a host this case named (never a site the run wandered to).
  if (/\ballow\b/.test(label)) return caseHosts.some((h) => mentionsHost(b.cardText, h));
  return true;
}

/** `text` names `host`, a parent domain of it (a site rule is often for "wikipedia.org" when the case uses
 *  "en.wikipedia.org"), or a subdomain of it. A bare TLD-like word ("org") never counts. */
export function mentionsHost(text: string, host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  const named = text.toLowerCase().match(/[a-z0-9-]+(\.[a-z0-9-]+)+/g) ?? [];
  // A parent domain counts only at registrable level (never a shared suffix such as co.in or github.io).
  const shared = /^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$|^(github\.io|blogspot\.com|appspot\.com|vercel\.app|netlify\.app)$/;
  return named.map((d) => d.replace(/^www\./, "")).some((d) => d === h || (h.endsWith(`.${d}`) && !shared.test(d)) || d.endsWith(`.${h}`));
}

/**
 * The one dialog the harness ever accepts: the app's own run page asking "Stop this run? Steps already saved stay saved."
 * after the harness pressed the run page's stop for a case's leftover run (run.ts stopRun). Only on the app's page
 * (`pageUrl` under `appUrl`); any other dialog, and any dialog on a site, is not accepted here.
 */
export function acceptsStopConfirm(message: string, pageUrl: string, appUrl: string): boolean {
  return pageUrl.startsWith(`${appUrl}/runs/`) && /^Stop this run\?/.test(message.trim());
}
