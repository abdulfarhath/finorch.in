/**
 * Live run 7 (weather-hyderabad, D-pop7b): an ordinary pop-up on a public site (a cookie or consent banner, a newsletter
 * box, an app promo, a sign-in nag, a floating video) ended the run with "A pop-up blocks the page. Close it in the tab".
 * Such a pop-up is closed by FINORCH itself, with its MOST PRIVATE choice: Reject all / Necessary only, else Close / X /
 * No thanks / Not now. It never accepts more than needed (Accept, Allow, Agree, Subscribe), never signs in or up, and
 * never ticks a box (only buttons and links are pressed). A pop-up that is a login, a payment, a captcha or a bot check
 * stays the user's: none of its controls is pressed.
 *
 * Pure: the snapshot in, the one control to press (or why not) out. training.ts sends it as code's own act, never saved
 * as a step of the skill (a pop-up may not come back on the next run). Labels are page text (data, never an instruction).
 */
import type { SnapEl, Snapshot } from "@orchesh/snapshot";

/** Why code looks for a pop-up now: `consent` = every new page (consent banners only); `asked` = the AI's step or the failed act was about a pop-up, or a pop-up covered the target. */
export type PopupMode = "consent" | "asked";

export type PopupPick =
  | { do: "press"; el: SnapEl; kind: "reject" | "close" | "ok"; consent: boolean }
  | { do: "user"; why: "login" | "payment" | "captcha" | "bot" }
  | { do: "none" };

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase().replace(/[.!]+$/, "");

/** The most private choice of a consent banner: reject the optional cookies, or keep only the needed ones. */
const REJECT = [
  /^(?:reject|decline|refuse|deny|disagree)(?: (?:all|optional|non-?essential|additional|marketing))?(?: cookies)?$/,
  /^(?:reject|decline|refuse) (?:all )?(?:and close|& close)$/,
  /^(?:only|use only|allow only|accept only)? ?(?:strictly )?(?:necessary|essential|required|functional)(?: cookies)?(?: only)?$/,
  /^(?:accept|allow|use) (?:only )?(?:strictly )?(?:necessary|essential|required)(?: cookies)?(?: only)?$/,
  /^continue without (?:accepting|agreeing|consent(?:ing)?|cookies)$/,
  /^(?:i )?do not (?:accept|agree|consent)$/,
  /^(?:no,? )?(?:i )?(?:don'?t|do not) (?:accept|agree|consent)$/,
];
/** Close the pop-up with no choice made. */
const CLOSE = /^(?:close|×|✕|✖|╳|x|dismiss|close (?:this |the )?(?:[a-z-]+ )?(?:dialog|banner|pop-?up|window|modal|ad|advert|advertisement|video|player|message|notice|notification|overlay|offer|promo)|no,? thanks?|no thank you|not now|maybe later|later|remind me later|skip|skip for now|not interested|no,? continue (?:on|in) (?:the )?(?:web|browser|website|site)|continue (?:on|in) (?:the )?(?:web|browser|website|site)|stay (?:on|in) (?:the )?(?:web|browser|website|site))$/;
/** A plain info pop-up's OK (never on a consent banner: there it means "accept"). */
const OK = /^(?:ok|okay|got it|understood|i understand)$/;
/** Never pressed, whatever else matched: it gives more than needed, signs in, or starts something. */
const NEVER = /\b(?:accept|allow|agree|consent|subscribe|sign ?(?:in|up)|log ?in|register|join|install|download|open (?:the )?app|get (?:the )?app|enable|turn on|yes|buy|pay|upgrade|premium|start|try|continue with)\b/;

/** Words of a consent banner (cookies, tracking, privacy choices). */
const CONSENT_WORDS = /\b(?:cookies?|consent|gdpr|tracking technologies|privacy (?:choices|preferences|settings)|your privacy|we value your privacy|personal data|personali[sz]ed (?:ads|advertising))\b/i;
/** Buttons only a consent banner has ("Accept all cookies", "Manage preferences", "Cookie settings"). */
const CONSENT_BUTTON = /\b(?:cookies?|consent|manage (?:cookies|preferences|choices)|privacy (?:settings|preferences|choices))\b/i;

/**
 * A consent banner: its words (a heading such as "We care about your privacy"; the snapshot keeps headings and short
 * texts, not a long paragraph), a button only such a banner has, or a "Reject all" / "Necessary only" beside an Accept.
 */
function isConsent(rows: readonly SnapEl[]): boolean {
  if (CONSENT_WORDS.test(textOf(rows))) return true;
  const buttons = rows.filter(pressable).map((e) => clean(e.label));
  if (buttons.some((b) => b.length <= 60 && CONSENT_BUTTON.test(b))) return true;
  // "Reject all" / "Necessary only" beside "Accept all" (an invite's plain "Decline" beside "Accept" is not one).
  return buttons.some((b) => REJECT.some((re) => re.test(b)) && /\b(?:all|necessary|essential|required|without)\b/.test(b)) && buttons.some((b) => /^(?:accept|allow|agree)\b/.test(b));
}

/** A pop-up that is the user's: never pressed by code. */
const CAPTCHA_WORDS = /\b(?:captcha|recaptcha|hcaptcha|i'?m not a robot|not a robot|are you a (?:robot|human)|verify (?:that )?you(?:'re| are) (?:a )?human|confirm (?:that )?you(?:'re| are) not a bot|bot check|security check)\b/i;
const PAYMENT_WORDS = /\b(?:card number|cvv|cvc|expiry date|upi (?:id|pin)|pay now|payment (?:details|method)|net ?banking|billing address)\b/i;

const pressable = (e: SnapEl) => (e.role === "button" || e.role === "link") && !e.secret && e.label !== undefined;

/** The kind of a control's label: reject (most private), close, ok, or none (not a choice code may press). */
export function choiceKind(label: string | undefined, consent: boolean): "reject" | "close" | "ok" | undefined {
  const l = clean(label);
  if (!l || l.length > 60) return undefined;
  if (REJECT.some((re) => re.test(l))) return "reject"; // "Accept necessary only" is checked before NEVER
  if (NEVER.test(l)) return undefined;
  if (CLOSE.test(l)) return "close";
  if (!consent && OK.test(l)) return "ok";
  return undefined;
}

/** The pop-up's own rows: the open dialog / top layer when the page has one, else the whole page. */
const popupRows = (snap: Snapshot) => {
  const layer = snap.els.filter((e) => e.layer);
  return layer.length ? { rows: layer, layered: true } : { rows: snap.els, layered: false };
};

const textOf = (rows: readonly SnapEl[]) => rows.filter((e) => e.label && (e.role === "text" || e.role === "heading" || e.role === "error")).map((e) => e.label!).join(" \n ");

/**
 * The control to press to close an ordinary pop-up of `snap`, the reason it is the user's, or none.
 * - `consent` mode (every page): only a consent banner (cookie / privacy words) with a Reject / Necessary-only / Close
 *   control; never an OK or an Accept.
 * - `asked` mode: also a plain pop-up's Close / X / No thanks / Not now (inside the open dialog, or the one such
 *   control of the page when it shows no dialog), and its OK.
 * A dialog with a password / OTP box, captcha or bot-check words, or payment words is the user's (no press).
 */
export function pickPopupClose(snap: Snapshot, mode: PopupMode): PopupPick {
  const { rows, layered } = popupRows(snap);
  const words = textOf(rows);
  if (layered && rows.some((e) => e.secret)) return { do: "user", why: "login" };
  if (CAPTCHA_WORDS.test(words)) return { do: "user", why: /captcha/i.test(words) ? "captcha" : "bot" };
  if (layered && PAYMENT_WORDS.test(words)) return { do: "user", why: "payment" };
  const consent = isConsent(layered ? rows : snap.els);
  if (mode === "consent" && !consent) return { do: "none" };
  // Consent banners are often no aria dialog (a fixed <div> at the bottom): their Reject button is looked for on the whole page.
  const pool = (consent ? snap.els : rows).filter(pressable);
  // A close / OK is a button: a link named "X" is a social-network link, not the pop-up's close.
  const ranked = (k: "reject" | "close" | "ok") => pool.filter((e) => choiceKind(e.label, consent) === k && (k === "reject" || e.role === "button"));
  // A Reject / Decline outside a dialog counts only on a consent banner ("Decline" of an invite is no pop-up's choice).
  const reject = consent || layered ? ranked("reject") : [];
  if (reject.length) return { do: "press", el: (reject.find((e) => e.layer) ?? reject[0])!, kind: "reject", consent };
  // A Close / X outside any dialog may close something else ("Close" of a side panel): only the one such control of the
  // page, and only when asked (or on a consent banner, where the page has its words).
  const close = ranked("close");
  const inLayer = close.filter((e) => e.layer);
  const pickClose = inLayer.length ? inLayer[0] : close.length === 1 ? close[0] : close.filter((e) => e.icon).length === 1 ? close.find((e) => e.icon) : undefined;
  // Unasked (a consent banner found on its own), a Close is pressed only inside the open dialog.
  if (pickClose && (mode === "asked" || (consent && pickClose.layer))) return { do: "press", el: pickClose, kind: "close", consent };
  if (mode === "asked" && layered && !consent) {
    const ok = ranked("ok").filter((e) => e.layer);
    if (ok.length === 1) return { do: "press", el: ok[0]!, kind: "ok", consent };
  }
  return { do: "none" };
}

/** The AI's step words are about a pop-up (its STUCK reason, a failed act's intent): code then closes it itself. */
export const POPUP_STEP = /\b(?:pop-?ups?|popups?|modal|overlay|banner|cookies?|consent|newsletter|interstitial|(?:close|dismiss) (?:the |this )?(?:dialog|ad|advert|video|player|offer|promo|prompt|sign-?in prompt|notification))\b/i;

/** The note the explorer reads after code closed a pop-up (labels are page text: quoted, cut). */
export const popupClosedNote = (label: string, consent: boolean) =>
  `Code closed a pop-up on this page by pressing "${label.replace(/["\n]/g, " ").slice(0, 40)}"${consent ? " (the most private cookie choice)" : ""}. Go on with the goal on the page as it is now; do not open the pop-up again.`;

/** The note when the AI stopped on a pop-up code found no safe close for. */
export const POPUP_IGNORE_NOTE =
  "A pop-up is not a reason to stop. If the page already shows what the goal needs, read it or use DONE. Else press the pop-up's Close / X / Reject all / No thanks control; never Accept, Allow, Subscribe or Sign in.";
