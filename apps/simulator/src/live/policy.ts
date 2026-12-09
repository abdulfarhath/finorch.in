// What the live harness may press for the owner (10 Dec 2026). It stands in for the owner ONLY on these:
//   - allow a public test site the case names (site rule / side panel Allow), and start a learning run;
// and NEVER on a gate: payment, OTP, captcha, sign-in, card/PIN, signing, nor on Submit/Send/Pay/Buy/Order/Delete/Post.
// Free mode stays ON (lib/policy.ts default), so Next/Continue need no press. Anything else waits: the case then ends
// as "stuck" with the card's words in the report, which is the honest result.

/** Words on a card or button that mean an owner gate or an outward act. Any hit: the harness never presses. */
const GATE_WORDS = /\b(pay|payment|upi|otp|one[- ]time|captcha|sign[ -]?in|log[ -]?in|sign[ -]?up|register|password|card|cvv|pin|aadhaar|dsc|evc|sign the|submit|send|post|publish|buy|order now|place order|checkout|purchase|delete|remove|add to (cart|bag)|subscribe)\b/i;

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
  if (GATE_WORDS.test(b.cardText)) return false;
  // An allow press is only for a host this case named (never a site the run wandered to).
  if (/\ballow\b/.test(label)) return caseHosts.some((h) => mentionsHost(b.cardText, h));
  return true;
}

/** `text` names `host`, a parent domain of it (a site rule is often for "wikipedia.org" when the case uses
 *  "en.wikipedia.org"), or a subdomain of it. A bare TLD-like word ("org") never counts. */
export function mentionsHost(text: string, host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  const named = text.toLowerCase().match(/[a-z0-9-]+(\.[a-z0-9-]+)+/g) ?? [];
  return named.map((d) => d.replace(/^www\./, "")).some((d) => d === h || h.endsWith(`.${d}`) || d.endsWith(`.${h}`));
}
