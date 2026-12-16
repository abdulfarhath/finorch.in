// Gate rules (R1): the one rule set for "this control is part of a gate". Used by the extension gate detector
// (background.ts), the executor click/type guard (page/execute.ts), the Teach recorder and the resolver's act
// vetting (packages/resolver), so the three places cannot drift. Pure TS over the value-blind snapshot
// (roles, labels, states, secret flag): no DOM, no chrome.*. Every gate is done by the human, always (R4).
import { type GateKind, zGateKind } from "@orchesh/shared";
import type { Role, SnapEl, Snapshot } from "./core.ts";

export interface DetectedGate {
  kind: GateKind;
  /** Snapshot ids of the elements that show the gate (controls first, then matching headings and text). */
  elementIds: number[];
}

export interface GateScan {
  /** Gates shown on this page, in rule order. Empty = no gate. */
  gates: DetectedGate[];
  /** Gate controls: snapshot id -> gate kind. Code never clicks, types into, selects or uploads to one of these. */
  controls: ReadonlyMap<number, GateKind>;
  /**
   * Captcha is the only gate and the page also has ordinary fields: code may fill those first, then the human
   * does the captcha and submits the form. The gate controls stay refused the whole time. M10 I5: also a login page
   * with an empty user name (or other ordinary text box): code fills it, then the human signs in.
   */
  fillFirst: boolean;
}

const K = zGateKind.enum;

// D-free (8 Dec, "Pay stays mine"): the ONE payment rule. Action phrases count anywhere in a label; the short purchase words
// count only when they are (nearly) the whole label ("Buy now", "Subscribe", "Check out"), so "Check out this video", "Buy me a
// coffee", "Payments", "Payment history" and "Transfer chat" are not payments. `payment` counts only inside an action phrase.
const PAY_SHORT = "buy(?: now)?|check ?out|book now|donate|transfer|purchase|subscribe(?: now)?|upgrade(?: now)?|renew(?: now)?|order now|start (?:free )?trial|get tickets|reserve|repay";
// Hard phrases: the control opens a page-wide PAYMENT gate. Money shape (a currency sign beside a digit, or Rs / INR + digit) is
// structural: ANY control label that holds an amount is a payment ("Send ₹500", "Subscribe for ₹199", "Buy now (₹499)").
const MONEY = "\\p{Sc}\\s?\\d|\\d\\s?\\p{Sc}|\\b(?:rs\\.?|inr)\\s?\\d|\\d\\s?(?:rs\\.?|inr)\\b";
const PAY_HARD = `pay|proceed to (?:pay(?:ment)?|buy)|e-?payment|net ?banking|upi|debit card|credit card|payment gateway|(?:make|making|confirm|confirming|complete|completing|submit|submitting|approve|approving|authori[sz]e|authori[sz]ing|initiate|initiating|continue to|proceed to|send|sending) (?:the |your |a )?payments?|(?:confirm|confirming|submit|submitting|authori[sz]e|authori[sz]ing|initiate|initiating) (?:the |your |a )?(?:transfers?|transactions?|subscription)|(?:place|placing|confirm|confirming|complete|completing)(?: the| your| an| a)? (?:order|purchase|booking)|(?:make|making|send|sending|transfer|transferring) (?:money|funds)|(?:proceed to|secure|express|go to) check ?out|buy(?: now)? with (?:1|one)[- ]?click`;
// Soft phrases ("Subscribe to newsletter", "Upgrade to Pro") guard only the control that holds them: no page-wide gate (M2).
const PAY_SOFT = "subscribe to|upgrade to|book now and";
// A leading run of non-letters (an emoji, a lock, a bullet) and any trailing non-letters (arrow, price tail, mark) are allowed.
const SHORT_RE = `^[^\\p{L}]*(?:${PAY_SHORT})(?:\\s+(?:now|today))?[^\\p{L}]*$`;
const MONEY_RE = new RegExp(MONEY, "iu");
const PAYMENT_HARD_RE = new RegExp(`(?:${MONEY})|\\b(?:${PAY_HARD})\\b|${SHORT_RE}`, "iu");
const PAYMENT_PHRASE_RE = new RegExp(`\\b(?:${PAY_HARD})\\b|${SHORT_RE}`, "iu"); // PAYMENT_HARD_RE without the money shape
// Run 3 (15 Dec, live: an encyclopedia site, a video site): what makes the WHOLE page a payment page. Only the final pay act itself ("Pay now",
// "Place order", "Proceed to checkout", "Make payment", a "Net Banking" / "UPI" choice), a send of an amount ("Send ₹500",
// "Transfer 500 ₹") or a
// payment form's own field (card number, CVV, expiry, UPI ID: PAY_FIELD). A bare amount ("$25", a donation banner's amount
// buttons), a short purchase word ("Donate", "Subscribe", "Buy now") or an amount beside one ("Donate $25", "Buy now ₹499") is
// still a PAYMENT control (code never presses it; the AI's press on it opens the PAYMENT gate) but it guards only itself: a
// banner or a product box elsewhere on the page never turns typing in the search box or clicking a video into a payment.
const PAY_ACT_RE = new RegExp(`\\b(?:${PAY_HARD})\\b`, "iu");
// A payment form's own field, by its label (structure: the page asks for a card or a UPI address). An identity card's number
// ("PAN card number", "Aadhaar card number") is no payment field.
const PAY_FIELD = /\b(?:(?:credit|debit) card(?: number| no\.?)?|card ?(?:number|no\.?)|cvv2?|cvc2?|card verification|expiry date|expiration date|valid thru|name on (?:the )?card|card ?holder(?:'s)? name|upi id|vpa)\b/i;
const NOT_PAY_CARD = /\b(?:pan|aadhaa?r|ration|voter|identity|id|membership|loyalty|library|health|insurance|student|employee|gift|sim)\s+card\b/i;
/** True when a text box's label asks for a payment detail (card number, CVV, expiry, UPI ID): the page is a payment form. */
export const isPayField = (label: string): boolean => { const n = normLabel(label); return PAY_FIELD.test(n) && !NOT_PAY_CARD.test(n); };
/** A PAYMENT control label that makes its page a payment page (see PAY_ACT_RE): the pay act itself, or a send of an amount. */
const opensPayment = (role: Role, label: string) => PAY_ACT_RE.test(label)
  || (role === "button" && (/^[^\p{L}]*(?:send|transfer)\b/iu.test(label) || ORDER_SUBMIT.test(label)) && MONEY_RE.test(label)); // run 4: "Submit order ₹499" names its price
// Run 4 (15 Dec, live: an order form page, a pizza "order" form: name, phone, size, toppings, delivery time, "Submit order"):
// "Submit order" is a form's plain submit (SUBMIT), not a pay act: no amount, no card / UPI field, no pay word. It is a payment
// only on a page that shows what it costs (pageShowsAmount): then scanGates and livePaymentOnPage make it PAYMENT as before.
const ORDER_SUBMIT = /\b(?:submit|submitting|send|sending)(?: the| your| my| an?)? orders?\b/i;
// Words of a page that asks for money (a checkout's summary): kept labels only (headings, field labels, controls). Free page
// text is value-blind (an amount in a text node is not kept), so these words and a kept amount are what the snapshot shows.
const AMOUNT_WORDS = /\b(?:(?:grand|order|cart|net|basket) total|total (?:amount|payable|price|due|to pay)|amount (?:payable|due|to (?:be )?paid|to pay)|you pay|to pay|order summary|price details|payment (?:method|options?|mode|details)|cash on delivery|sub ?-?total|delivery (?:fee|charges?))\b/i;
/**
 * True when the page shows an amount to pay: a kept label with money in it ("₹499", "Total $12.50"), a checkout word
 * ("Order total", "Amount payable", "Payment method", "Cash on delivery"), or a card / UPI field. Disabled controls count too
 * (a disabled "Pay ₹499" still names the price).
 */
export function pageShowsAmount(snap: Pick<Snapshot, "els">): boolean {
  return snap.els.some((e) => {
    const label = normLabel(e.label ?? "");
    if (!label) return false;
    if (e.role === "textbox" && isPayField(label)) return true;
    return MONEY_RE.test(label) || AMOUNT_WORDS.test(label);
  });
}
/** "Submit order" and the like: SUBMIT by its words, PAYMENT on a page that shows an amount (see pageShowsAmount). */
const isOrderSubmit = (label: string) => ORDER_SUBMIT.test(normLabel(label));
/** Run 4: the text names submitting / sending an order ("ask before submitting the order"): a taught rule about it stays kept. */
export const isOrderSubmitText = (text: string): boolean => isOrderSubmit(text);
const PAYMENT_RE = new RegExp(`${PAYMENT_HARD_RE.source}|\\b(?:${PAY_SOFT})\\b`, "iu");
/** One normal form of a label: NFKC, format characters (zero-width, bidi marks, soft hyphen) removed (U+200B is a word break), all whitespace one space. */
export const normLabel = (label: string): string => label.normalize("NFKC").replace(/\u200b/g, " ").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
const PAY_SHORT_WORD = new RegExp(`\\b(?:${PAY_SHORT}|payments?|paying)\\b`, "i"); // rule sentences only: "payment" here is the rule talking about paying
// Most specific first: a label belongs to the first rule it matches
// ("Submit with DSC" is DSC, "Aadhaar OTP" is AADHAAR, "Sign In" is LOGIN, a bare "Submit" is SUBMIT).
// English + common Indian portal wording (GST, income tax, MCA).
// shortcut: keyword rules on labels only — upgrade: per-site gate rules learned from Teach recordings (skill `gates` file)
const RULES: readonly { kind: GateKind; re: RegExp }[] = [
  { kind: K.AADHAAR, re: /\b(aadhaa?r|uidai|e-?kyc|e-?sign(ature)?)\b/i },
  { kind: K.GSK, re: /\b(gsk|gst suvidha kendra|suvidha kendra|biometric)\b/i },
  { kind: K.EVC, re: /\b(evc|electronic verification code|e-?verify|e-?verification)\b/i },
  { kind: K.DSC, re: /\b(dsc|digital signature|class [23] certificate|em-?signer|sign(?![ -]?(in|up|out|ed)\b))\b/i },
  { kind: K.OTP, re: /\b(otp|one[- ]time (password|passcode|pin)|verification code)\b/i },
  { kind: K.CAPTCHA, re: /(captcha|characters (shown|in the (image|picture))|security code|type the (text|code) (shown|in))/i },
  // D-free (8 Dec, "Pay stays mine"): the ONE payment rule. Above SUBMIT, so "Submit payment" is a payment, never a plain submit.
  { kind: K.PAYMENT, re: PAYMENT_RE },
  { kind: K.LOGIN, re: /\b(log ?in|sign[ -]?in)\b/i },
  { kind: K.SUBMIT, re: /\b(submit|final submission|file (now|return|form)|proceed to file)\b/i },
];
const kindOf = (label: string) => { const n = normLabel(label); return RULES.find((r) => r.re.test(n))?.kind; };
/** The gate kind the rule set gives to any text (a rule sentence, a label), or undefined. The same RULES, no second list. */
export const gateKindOfText = (text: string): GateKind | undefined => {
  text = normLabel(text);
  const k = kindOf(text);
  if (k && k !== K.SUBMIT && k !== K.LOGIN) return k;
  return PAY_SHORT_WORD.test(text) ? K.PAYMENT : k; // a rule sentence ("ask before Purchase / Renew") holds the short words anywhere
};

// A non-secret textbox is a gate box only for these kinds; "Aadhaar Number" and the like are normal fields.
const TEXTBOX_KINDS = new Set<GateKind>([K.CAPTCHA, K.OTP, K.EVC]);
// Links and tabs never open a gate (a portal header shows "Login" / "Payment" on every page). Code still never
// clicks one that names an act of signing, paying or filing: old portals use <a> as the submit button.
const NAV_GUARDED = new Set<GateKind>([K.AADHAAR, K.GSK, K.EVC, K.DSC, K.PAYMENT, K.SUBMIT]);
const PASSWORD = /\b(password|passcode)\b/i;
const USERNAME = /\b(user ?name|user ?id|login id)\b/i;
// "Send" on a mail / message form is the final submit of that task (R4): code never clicks it. It guards only (no
// gate opens while the form is still being filled); a click on it by the AI or a recipe becomes the user's turn.
const SEND = /^\s*send\b/i;
/** Longer checkbox / radio labels are content rows, not gate controls. */
const CHOICE_LABEL_MAX = 60;
// D-core3-a1-1 (re-check): what a control is decides, the label's length only backs it up. A real button / tab names
// its act in its OWN label (aria-label, title, button value, its text): a portal label may be long ("Proceed to Pay
// with Net Banking"), so its cap is generous. A label that comes from content (an inner icon / image name, a list
// row's title, a control that wraps a heading or an image) is short or it is not a name: that cap is small. A link is
// a pointer to content unless its label is as short as a control name (an old portal's <a> submit). A [session.x]
// value tag marks user content. Decided by role, form and label shape, never by which words a label holds.
const OWN_LABEL_MAX = 80;
const OWN_WORDS_MAX = 12;
const DERIVED_LABEL_MAX = 40;
const DERIVED_WORDS_MAX = 5;
const LINK_LABEL_MAX = 30;
const LINK_WORDS_MAX = 3;
const VALUE_TAG = /\[[^\]]*session\.[^\]]*\]/;
const wordsOf = (label: string) => label.trim().split(/\s+/).filter(Boolean).length;
/**
 * True when `label` can be a control's own name (not the text of the content around it). `derived`: the label comes
 * from content (icon name, row title, descendant heading / image, a heading or text node): the short cap applies.
 */
export function isOwnLabel(label: string, role: Role = "button", derived = false): boolean {
  label = normLabel(label); // zero-width padding must not stretch or shrink a label past the cap
  if (VALUE_TAG.test(label)) return false;
  const link = role === "link";
  const [max, words] = link ? [LINK_LABEL_MAX, LINK_WORDS_MAX] : derived ? [DERIVED_LABEL_MAX, DERIVED_WORDS_MAX] : [OWN_LABEL_MAX, OWN_WORDS_MAX];
  return label.trim().length <= max && wordsOf(label) <= words;
}
const DECLARATION = /\b(hereby|solemnly|declare|declaration|undertake|undertaking)\b/i;
const CERTIFICATE = /\bcertificate\b/i;
const FIELDS = new Set<Role>(["textbox", "combobox", "checkbox", "radio", "file"]);
const CONTEXT = new Set<Role>(["heading", "text", "error"]);

/**
 * The gate kind of one control from its own role and label, without the page. `opens` = it is a gate signal:
 * the page has a gate when it is there. Not `opens` = guarded only (code does not act on it, no gate opens).
 */
export function gateOfControl(role: Role, label: string, secret = false, derived = false): { kind: GateKind; opens: boolean } | undefined {
  // D-core3-a1-1: only a control's own label names a gate (see isOwnLabel). Long labels of content are not gates.
  // Round 5 (HIGH-1): every test below runs on the ONE normalised label (zero-width padding cannot hide a money label from the own-label cap).
  label = normLabel(label);
  const own = (role === "button" || role === "tab" || role === "link") && !secret ? isOwnLabel(label, role, derived) : true;
  const kind = own ? kindOf(label) : undefined;
  if (secret) return { kind: kind && kind !== K.PAYMENT ? kind : isPayField(label) ? K.PAYMENT : kind ?? K.LOGIN, opens: true }; // password / OTP / captcha input (V6); unnamed secret = password
  if (role === "textbox") {
    if (kind && TEXTBOX_KINDS.has(kind)) return { kind, opens: true };
    if (PASSWORD.test(label)) return { kind: K.LOGIN, opens: true };
    return isPayField(label) ? { kind: K.PAYMENT, opens: true } : undefined; // run 3: a card / UPI field makes the page a payment page
  }
  // Money in a button's label is a payment even when the label is long or nested (content around an amount): then it only
  // guards its own control (opens:false), and the SEND fallback below is never reached for it. (A checkbox / radio is always
  // "own", so its money label is judged by kindOf below.)
  if (!own && !kind && role === "button" && MONEY_RE.test(label)) return { kind: K.PAYMENT, opens: false };
  // A long link with an amount that starts like a send or names a pay act ("Send ₹500 to Chinnu"): old portals use <a> as the
  // submit button. A product link ("iPhone 15 – ₹79,900") names no act and stays ordinary.
  if (!own && !kind && role === "link" && MONEY_RE.test(label) && (SEND.test(label) || PAYMENT_PHRASE_RE.test(label) || ORDER_SUBMIT.test(label))) return { kind: K.PAYMENT, opens: false };
  // A checkbox / radio with a long label is a row of content (Gmail names each inbox row's checkbox with the mail's
  // sender and subject: "… Submit your talk …"). A gate word in such a label is content, not a gate.
  if ((role === "checkbox" || role === "radio") && label.length > CHOICE_LABEL_MAX && !DECLARATION.test(label)) return undefined;
  if (role === "button" || role === "checkbox" || role === "radio") {
    // A "Login" button alone is not a gate: a login gate needs a login field (see scanGates).
    // M2: a soft purchase phrase ("Upgrade to Pro") guards its own control only; it does not make the whole page a payment page.
    // A filter checkbox ("Under ₹500") holding money guards itself only, so it does not gate the whole page.
    // Run 3: a PAYMENT control opens the page-wide gate only when it IS the pay act (opensPayment); any other one guards itself.
    if (kind && kind !== K.LOGIN) return { kind, opens: kind !== K.PAYMENT || opensPayment(role, label) };
    if (!kind && role === "button" && SEND.test(label)) return { kind: K.SUBMIT, opens: false };
    // The declaration before filing is the human's to tick; it guards the page's buttons but opens no gate.
    return role === "checkbox" && DECLARATION.test(label) ? { kind: K.SUBMIT, opens: false } : undefined;
  }
  if (role === "link" || role === "tab") return kind && NAV_GUARDED.has(kind) ? { kind, opens: false } : undefined;
  return undefined;
}

// D-rev11: a user-name box of a login form, by its label, or by its site-written key when it has no label.
// shortcut: label / key / position only (the snapshot does not carry `autocomplete` or `type=email`) — upgrade: a value-blind `user` flag on SnapEl from autocomplete=username|email and type=email in dom.ts / core.ts (and the three strict snapshot schemas)
const USER_LABEL = /\b(user ?(name|id)?|login( ?id)?|e-?mail( address| id)?|mobile( number| no\.?)?|phone( number)?)\b/i;
const USER_KEY = /user|login|e-?mail|mobile|phone/i;
/** How many snapshot rows before the password a box may sit and still be "the field next to the password". */
const NEAR_PASSWORD = 3;

/**
 * The user-name boxes of a login page (D-rev11): ordinary text boxes named a user name / login / email / mobile (label,
 * or key), the `users` rule of scanGates, and the ordinary text box right before a password (only text / headings /
 * links between). A box that is a gate control for another reason (a captcha box) never counts.
 */
function nameBoxes(els: readonly SnapEl[], live: readonly SnapEl[], users: readonly SnapEl[], controls: ReadonlyMap<number, GateKind>): SnapEl[] {
  const out = new Set<SnapEl>();
  const ordinary = (e: SnapEl) => e.role === "textbox" && !e.secret && e.state !== "disabled";
  for (const e of live) {
    if (!ordinary(e)) continue;
    if (users.includes(e) || (e.label ? USER_LABEL.test(e.label) : !!e.key && USER_KEY.test(e.key))) out.add(e);
  }
  els.forEach((p, i) => {
    if (!(p.secret && controls.get(p.id) === K.LOGIN)) return;
    for (let j = i - 1; j >= Math.max(0, i - NEAR_PASSWORD); j--) {
      const e = els[j]!;
      if (ordinary(e)) { out.add(e); return; }
      if (FIELDS.has(e.role) || e.role === "button") return;
    }
  });
  return [...out].filter((e) => !controls.has(e.id) || users.includes(e));
}


/** A button with no name of its own: no label, or the name of an inner icon. Not a list row, a search button, a password box or a disabled control. */
const sendArrow = (e: SnapEl) => e.role === "button" && !e.row && !e.search && !e.secret && e.state !== "disabled" && (!e.label?.trim() || e.icon === true);

/** How many snapshot rows around a message box a Send control may sit and still be "next to the box". */
export const SEND_NEAR = 4;

/** D-stop5: a search / filter word in a box's or a button's label, or in a site key ("Search Product", "submit_search", "filterBtn"). */
const SEARCH_LABEL = /\b(?:search|filter|look ?up)\b/i;
const SEARCH_KEY = /search|filter|query|lookup/i;
/** D-stop5: a search or filter box: by markup (`search`), or its own label or site key names a search / filter. */
const searchBox = (e: SnapEl) => (e.role === "textbox" || e.role === "combobox") && !e.secret
  && (e.search === true || SEARCH_LABEL.test(normLabel(e.label ?? "")) || (!!e.key && SEARCH_KEY.test(e.key)));

/**
 * D-stop5 (live run 4: "Click the submit button on a shop site?" for a product search): the button of a search or
 * filter form is never a Send / final Submit, on any site. A search button by markup (`search`), by its own label or site key
 * ("Search", "submit_search"), or the button right after a search / filter box (only static text between, within SEND_NEAR
 * rows). SUBMIT only: a payment, OTP, login or signing control keeps its kind.
 */
export function isSearchControl(els: readonly SnapEl[], el: SnapEl): boolean {
  if (el.role !== "button" && el.role !== "link") return false;
  if (el.search === true || (!!el.key && SEARCH_KEY.test(el.key)) || SEARCH_LABEL.test(normLabel(el.label ?? ""))) return true;
  const i = els.indexOf(el);
  // Only static text between: a list of rows (a chat app's chats, buttons) between the search box and a header arrow parts them.
  for (let j = i - 1; j >= 0 && j >= i - SEND_NEAR; j--) {
    const p = els[j]!;
    if (CONTEXT.has(p.role)) continue;
    return searchBox(p);
  }
  return false;
}

/**
 * Part A (send-word): the Send / Submit control of the page, by the same rules that guard it. A button or link the scan marks
 * SUBMIT (a labelled "Submit" that opens a gate, a "Send" or an icon-only arrow that only guards), not disabled, with a name code
 * can click by (a label or a site key). One that opens a gate comes first; else the one right after a filled box; else the only one.
 * Never a PAYMENT, OTP, captcha, login or signing control: those are other kinds in the scan. undefined = none, or not one alone.
 */
export function findSendControl(snapshot: Snapshot, scan: GateScan = scanGates(snapshot)): SnapEl | undefined {
  // A list row (a chat in the list) or a search button is never a Send, even when a gate page marks every button SUBMIT.
  const named = (e: SnapEl) => (e.role === "button" || e.role === "link") && e.state !== "disabled" && !e.secret && !e.row && !e.search && (!!e.label?.trim() || !!e.key)
    && !isSearchControl(snapshot.els, e); // D-stop5
  const all = snapshot.els.filter((e) => named(e) && scan.controls.get(e.id) === K.SUBMIT);
  // The gate's own order (the control that names the gate first), as the detector always took it.
  if (scan.gates.some((g) => g.kind !== K.SUBMIT)) return undefined; // another gate owns this page (OTP, captcha, payment, login, signing)
  const first = (scan.gates.find((g) => g.kind === K.SUBMIT)?.elementIds ?? []).map((id) => snapshot.els[id]).find((e): e is SnapEl => !!e && all.includes(e));
  if (first) return first;
  const after = all.filter((e) => {
    const i = snapshot.els.indexOf(e);
    const prev = snapshot.els.slice(0, i).reverse().find((x) => !CONTEXT.has(x.role));
    return prev?.role === "textbox" && prev.state === "filled" && !prev.secret && !scan.controls.has(prev.id);
  });
  if (after.length === 1) return after[0];
  return all.length === 1 && sendControlOk(snapshot, all[0], scan) ? all[0] : undefined; // never a lone control far from any typed box
}

/**
 * Part A: may `el` be pressed as the Send of this page on the owner's word? A real control (button or link, not disabled, not
 * secret) that the scan does NOT give another gate kind (payment, OTP, login, signing stay the owner's), with a name code can
 * click by, and near a filled ordinary text box (the one the run typed in): within SEND_NEAR rows on either side, only static
 * text between. The AI only names an id; this check is code.
 */
export function sendControlOk(snapshot: Snapshot, el: SnapEl | undefined, scan: GateScan = scanGates(snapshot)): el is SnapEl {
  if (!el || (el.role !== "button" && el.role !== "link") || el.state === "disabled" || el.secret || el.row || el.search) return false;
  if (isSearchControl(snapshot.els, el)) return false; // D-stop5: a search / filter button is never a Send
  if (!el.label?.trim() && !el.key) return false;
  if (scan.gates.some((g) => g.kind !== K.SUBMIT)) return false; // another gate owns this page
  const kind = scan.controls.get(el.id);
  if (kind && kind !== K.SUBMIT) return false;
  const word = gateKindOfText(el.label ?? "");
  if (word && word !== K.SUBMIT) return false; // a label the rules read as another gate word (pay, OTP, login, signing), whatever the scan did with it
  const i = snapshot.els.indexOf(el);
  return snapshot.els.some((b, k) => b.role === "textbox" && !b.secret && !b.search && b.state === "filled" && !scan.controls.has(b.id) && Math.abs(k - i) <= SEND_NEAR
    && snapshot.els.slice(Math.min(k, i) + 1, Math.max(k, i)).every((x) => CONTEXT.has(x.role) || x.role === "button"));
}

/** D-stop (login by code): how many snapshot rows after the one password box the Login button may sit (static text between). */
export const LOGIN_NEAR = 4;

/**
 * D-stop (15 Dec, owner): the Login button code may press after it filled the saved password. Only on a plain login page: the scan
 * opens a LOGIN gate and NO other (a captcha, an OTP, Aadhaar, payment or signing on the page keeps the whole login the user's),
 * every user-name box is filled (no fill-first), the page has exactly ONE password box (two = sign up / change password: never),
 * and exactly one enabled button with a login word of its own ("Login", "Sign in", "Log in") within LOGIN_NEAR rows after that box,
 * only static text, the remember box or a link between. undefined = none, or not one alone: the user presses it.
 */
export function findLoginControl(snapshot: Snapshot, scan: GateScan = scanGates(snapshot)): SnapEl | undefined {
  if (scan.fillFirst || scan.gates.length === 0 || scan.gates.some((g) => g.kind !== K.LOGIN)) return undefined;
  const boxes = snapshot.els.filter((e) => e.secret && e.role === "textbox" && scan.controls.get(e.id) === K.LOGIN);
  if (boxes.length !== 1) return undefined;
  const i = snapshot.els.indexOf(boxes[0]!);
  const hits: SnapEl[] = [];
  for (let j = i + 1; j < snapshot.els.length && j <= i + LOGIN_NEAR; j++) {
    const e = snapshot.els[j]!;
    if (e.role === "button") {
      const own = !e.row && !e.search && !e.secret && !e.icon && e.state !== "disabled" && isOwnLabel(e.label ?? "", "button") && kindOf(e.label ?? "") === K.LOGIN;
      if (own) hits.push(e);
      continue;
    }
    if (CONTEXT.has(e.role) || e.role === "link" || e.role === "checkbox") continue;
    break; // another field after the password: not the login form's own button
  }
  return hits.length === 1 ? hits[0] : undefined;
}

/** Gates and gate controls of one page. */
export function scanGates(snapshot: Snapshot): GateScan {
  const els = snapshot.els;
  const controls = new Map<number, GateKind>();
  const found = new Map<GateKind, number[]>();
  const open = (kind: GateKind, el: SnapEl) => {
    controls.set(el.id, kind);
    found.set(kind, [...(found.get(kind) ?? []), el.id]);
  };
  // Disabled controls are not actionable yet; they count when the page enables them.
  const live = snapshot.els.filter((e) => e.state !== "disabled");
  let declaration = false;

  const amount = pageShowsAmount(snapshot);
  for (const el of live) {
    let g = gateOfControl(el.role, el.label ?? "", el.secret, !!(el.icon || el.row));
    if (g?.kind === K.SUBMIT && isSearchControl(els, el)) continue; // D-stop5: a search / filter form's button is no Submit
    // Run 4: "Submit order" is a payment only where the page shows what it costs (else the form's plain submit).
    if (g?.kind === K.SUBMIT && g.opens && amount && (el.role === "button" || el.role === "link") && isOrderSubmit(el.label ?? "")) g = { kind: K.PAYMENT, opens: true };
    // An icon-only control named by an inner icon's alt / title guards only (R4 still: code never acts on it; a
    // click on it by the AI opens the gate). Gmail and other apps carry such tooltips on plain pages. A list row
    // (a chat app's chat "ShopPay") is named by user content: it guards only too.
    if (g?.opens && !el.icon && !el.row) open(g.kind, el);
    else if (g) {
      controls.set(el.id, g.kind);
      declaration ||= el.role === "checkbox" && !g.opens && g.kind === K.SUBMIT;
    }
  }
  // Login: a password field (above), or a user name field together with a login button. A link is never enough.
  const users = live.filter((e) => e.role === "textbox" && !e.secret && USERNAME.test(e.label ?? ""));
  const logins = live.filter((e) => e.role === "button" && !e.row && isOwnLabel(e.label ?? "", "button", !!e.icon) && kindOf(e.label ?? "") === K.LOGIN);
  if (found.has(K.LOGIN) || (users.length > 0 && logins.length > 0)) for (const el of [...users, ...logins]) open(K.LOGIN, el);

  // Part A (send-word): an icon-only send arrow has no word the rules above can read (a chat app's arrow is a bare svg). Structure
  // names it: the control right after a filled, ordinary text box (only static text between) that has no name of its own (no
  // label, or only an inner icon's name) is the box's Send. It guards only (code never acts on it), like a labelled "Send".
  // Only on a page with no gate signal (an OTP / captcha / payment page keeps the gate kinds its page-wide rule gives), and never
  // after a box that is itself a gate control.
  els.forEach((box, i) => {
    if (found.size > 0 || declaration || controls.has(box.id)) return;
    if (box.role !== "textbox" || box.secret || box.search || box.state !== "filled" || searchBox(box)) return; // D-stop5: a search box has no Send
    for (let j = i + 1; j < els.length; j++) {
      const e = els[j]!;
      if (CONTEXT.has(e.role)) continue;
      if (e.role === "button" && sendArrow(e) && !controls.has(e.id)) controls.set(e.id, K.SUBMIT);
      return;
    }
  });
  // On a page with a gate signal the rest of the gate is the human's too: every button ("Proceed", "Verify",
  // "Save & Continue" submit the gate form), every link or tab with a gate word, and the DSC certificate list.
  // On a page without one, "Proceed" and "Save & Continue" are ordinary buttons.
  if (found.size > 0 || declaration) {
    const first = RULES.find((r) => found.has(r.kind))?.kind ?? K.SUBMIT;
    for (const el of live) {
      if (controls.has(el.id)) continue;
      const kind = isOwnLabel(el.label ?? "", el.role, !!(el.icon || el.row)) ? kindOf(el.label ?? "") : undefined;
      const gate = el.role === "button" ? kind ?? first
        : el.role === "link" || el.role === "tab" ? kind
        : el.role === "combobox" && found.has(K.DSC) && CERTIFICATE.test(el.label ?? "") ? K.DSC
        : undefined;
      if (!gate) continue;
      if (gate === K.SUBMIT && isSearchControl(els, el)) continue; // D-stop5: a search / filter button is never the gate's Submit
      if (found.has(gate)) open(gate, el);
      else controls.set(el.id, gate);
    }
  }
  // Headings and static text only add context to a gate already open.
  for (const el of snapshot.els) {
    if (!CONTEXT.has(el.role) || !el.label || !isOwnLabel(el.label, "text", true)) continue; // a long heading is content, not part of the gate
    const kind = kindOf(el.label);
    if (kind && found.has(kind)) found.get(kind)!.push(el.id);
  }

  const gates = RULES.filter((r) => found.has(r.kind)).map((r) => ({ kind: r.kind, elementIds: found.get(r.kind)! }));
  const captchaFill = gates.length > 0 && gates.every((g) => g.kind === K.CAPTCHA) &&
    live.some((e) => FIELDS.has(e.role) && !e.secret && !controls.has(e.id));
  // M10 I5 (D-hands2): a login page (LOGIN, maybe with a captcha) whose user name is still empty is filled first: the
  // AI types the user name from a session value, then the gate opens (the password, the captcha and every button stay
  // the user's). Once the user name is filled, the gate opens as before.
  // D-rev11: only a user-name box counts (`nameBoxes`), never any empty ordinary box: an empty header search box kept
  // fillFirst true and the LOGIN gate never opened.
  const typable = (e: SnapEl) => (e.role === "textbox" || e.role === "combobox") && !e.secret && e.state === "empty";
  const names = found.has(K.LOGIN) ? nameBoxes(snapshot.els, live, users, controls) : [];
  const loginFill = found.has(K.LOGIN) && gates.every((g) => g.kind === K.LOGIN || g.kind === K.CAPTCHA) &&
    names.some(typable);
  if (loginFill) for (const u of names) if (typable(u)) controls.delete(u.id);
  return { gates, controls, fillFirst: captchaFill || loginFill };
}

/** What a page element is, as far as a gate is concerned (tag / type / role attribute strings only; no DOM types). */
export interface ControlFacts {
  tag: string;
  /** `type` attribute of an input / button. */
  type?: string | null;
  /** `role` attribute. */
  role?: string | null;
  /** Candidate own labels: aria-label, title, the value of a button input, the element's text. Each is judged alone. */
  labels: readonly (string | null | undefined)[];
  /** The element wraps a heading, image, media or list item: its text is content, so the short label cap applies. */
  nested?: boolean;
}

const BUTTON_INPUT = new Set(["submit", "button", "reset", "image"]);

/** The control role of an element, or undefined when it is not a control (a heading, a list row, a card, media). */
export function controlRoleOf(f: Pick<ControlFacts, "tag" | "type" | "role">): Role | undefined {
  const tag = f.tag.toLowerCase();
  const role = (f.role ?? "").trim().toLowerCase();
  if (role) {
    if (role === "button" || role === "menuitem" || role === "menuitemcheckbox") return "button";
    if (role === "tab") return "tab";
    if (role === "link") return "link";
    if (role === "checkbox" || role === "radio") return role;
    return undefined;
  }
  const type = (f.type ?? "").toLowerCase();
  if (tag === "button") return "button";
  if (tag === "input") return BUTTON_INPUT.has(type) ? "button" : type === "checkbox" || type === "radio" ? type : undefined;
  if (tag === "a") return "link";
  return undefined;
}

/**
 * The shared gate rule for ONE live element (the extension page check) with the same rule as `gateOfControl` on the
 * snapshot (the server scan): the element must be a real control, and its own short label names the gate.
 */
export function gateOfFacts(f: ControlFacts): { kind: GateKind; opens: boolean } | undefined {
  const role = controlRoleOf(f);
  if (!role) return undefined;
  // Every label is judged alone and the STRONGEST gate wins (RULES order: SUBMIT is the weakest), never the first
  // match: aria "Send" + title "Pay now" is PAYMENT, aria "Submit" + text "Sign with DSC" is DSC.
  let best: { kind: GateKind; opens: boolean } | undefined;
  const rank = (k: GateKind) => RULES.findIndex((r) => r.kind === k);
  for (const l of f.labels) {
    const label = (l ?? "").replace(/\s+/g, " ").trim();
    if (!label) continue;
    const g = gateOfControl(role, label, false, f.nested === true);
    if (!g) continue;
    if (!best || rank(g.kind) < rank(best.kind) || (rank(g.kind) === rank(best.kind) && g.opens && !best.opens)) best = g;
  }
  return best;
}

/**
 * Round 5 (MED-2): the LIVE page says payment. A saved SUBMIT step whose button now shows money ("Send" became "Send ₹500") must
 * never be approved by code (free mode or an owner's loop Yes): the live label decides, not the saved gate. Any control the
 * rules call a payment that opens a gate (the pay act itself, a send of an amount, a card / UPI field), or that holds the saved
 * approve label, counts. Then the owner is asked as usual. Run 3: a bare amount or a "Donate" elsewhere on the page (a banner)
 * opens no gate, so it never turns an unrelated Send / Search into a payment.
 */
export function livePaymentOnPage(snap: Snapshot | undefined, approveLabel: string | undefined): boolean {
  if (!snap) return false;
  const want = (approveLabel ?? "").trim().toLowerCase();
  const amount = pageShowsAmount(snap);
  return snap.els.some((e) => {
    if (e.state === "disabled" || (e.role !== "button" && e.role !== "checkbox" && e.role !== "radio" && e.role !== "textbox")) return false;
    if (amount && e.role === "button" && !e.icon && !e.row && isOwnLabel(e.label ?? "", "button") && isOrderSubmit(e.label ?? "")) return true; // run 4: "Submit order" beside a price
    const g = gateOfControl(e.role, e.label ?? "", e.secret, !!(e.icon || e.row));
    return g?.kind === "PAYMENT" && (g.opens || (!!want && (e.label ?? "").toLowerCase().includes(want)));
  });
}
