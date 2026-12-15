/**
 * D-stop (15 Dec 2026, owner): the FIXED stop list. The one place that says where a run stops for the owner at a Send / Submit /
 * File / Pay / sign step. It replaces the model's guessing of "final submit" (and free mode's part in Send / Submit approval).
 *
 *   PAYMENT, DSC, EVC          always stop, on every site. Neither the Settings toggle nor an order's words lift it ("Pay stays mine").
 *   SUBMIT on a payment host   always stop too (a Submit on a checkout / gateway page is a payment).
 *   SUBMIT on a stop site      (a government portal, a bank's net banking, or a host code cannot read) stops when the owner's
 *                              "Stop before final submit" toggle is ON (default) and the order does not itself name the act.
 *   SUBMIT on a send site      (a mail or chat app: WhatsApp, Gmail, Outlook, …) always stops: the draft card (panel spec 4, owner
 *                              15 Dec: "only a press of the card's Send sends it"; neither the toggle nor the order's words lift it).
 *   SUBMIT anywhere else       never stops: code presses it (no approve card).
 *   CAPTCHA, OTP, AADHAAR, GSK always the owner's (human gates). LOGIN is the code-login path (engine), never an approve here.
 *
 * Pure: no database, no DOM. Hosts may carry a port ("localhost:3100").
 */
import { isGovHost, isPayHost } from "./gov";
import { isSendSite } from "../components/templates/handoff"; // relative: node:test has no "@/" alias

/** Gate kinds that stop on every site, always. */
export const ALWAYS_STOP: ReadonlySet<string> = new Set(["PAYMENT", "DSC", "EVC"]);

/**
 * Net-banking hosts of major Indian and global banks (suffix match on a label boundary: `x.hdfcbank.com` counts, `hdfcbank.com.evil.io`
 * does not). A host whose own labels hold a net-banking word ("netbanking.x.in", "corp-ibanking.y.com") counts too.
 */
// shortcut: a fixed suffix list of bank hosts — upgrade: a maintained bank-domain list (RBI scheduled banks + global) loaded from a reviewed data file
export const BANK_SUFFIXES: readonly string[] = [
  // India: public sector
  "onlinesbi.sbi", "onlinesbi.com", "sbi.co.in", "sbi.bank.in", "pnbindia.in", "netpnb.com", "bankofbaroda.in", "bobibanking.com", "bankofbaroda.com",
  "canarabank.com", "canarabank.in", "unionbankofindia.co.in", "unionbankonline.co.in", "bankofindia.co.in", "bankofindia.com", "indianbank.in",
  "indianbank.net.in", "centralbankofindia.co.in", "centralbank.net.in", "iob.in", "iobnet.co.in", "ucobank.com", "ucoebanking.com",
  "bankofmaharashtra.in", "mahaconnect.in", "psbindia.com", "idbibank.in", "idbi.com",
  // India: private and small finance banks
  "hdfcbank.com", "hdfc.bank.in", "icicibank.com", "icici.bank.in", "axisbank.com", "axis.bank.in", "kotak.com", "kotak811.com", "kotakbank.com",
  "yesbank.in", "yesbank.co.in", "indusind.com", "indusind.bank.in", "idfcfirstbank.com", "idfcfirst.bank.in", "federalbank.co.in", "fednetbank.com",
  "southindianbank.com", "sibernet.co.in", "karnatakabank.com", "karnatakabank.co.in", "kvb.co.in", "kvbin.com", "cityunionbank.com", "cub.bank.in",
  "rblbank.com", "bandhanbank.com", "aubank.in", "dcbbank.com", "tmb.in", "jkbank.com", "jkbank.net", "equitasbank.com", "ujjivansfb.in",
  "csb.co.in", "dhanbank.com", "nainitalbank.co.in", "saraswatbank.com", "esafbank.com",
  // India: foreign banks
  "hsbc.co.in", "citibank.co.in", "online.citibank.co.in", "sc.com", "dbs.com", "dbs.com.sg", "dbs.in", "deutschebank.co.in", "db.com",
  // Global
  "chase.com", "jpmorgan.com", "bankofamerica.com", "wellsfargo.com", "citi.com", "citibank.com", "usbank.com", "pnc.com", "capitalone.com",
  "truist.com", "tdbank.com", "td.com", "rbc.com", "rbcroyalbank.com", "scotiabank.com", "bmo.com", "cibc.com", "ally.com", "americanexpress.com",
  "discover.com", "hsbc.com", "hsbc.co.uk", "barclays.co.uk", "barclays.com", "lloydsbank.com", "natwest.com", "rbs.co.uk", "santander.co.uk",
  "santander.com", "halifax.co.uk", "nationwide.co.uk", "monzo.com", "starlingbank.com", "revolut.com", "deutsche-bank.de", "commerzbank.de",
  "bnpparibas", "bnpparibas.com", "societegenerale.fr", "credit-agricole.fr", "ing.com", "ing.nl", "ing.de", "abnamro.nl", "rabobank.nl",
  "ubs.com", "credit-suisse.com", "unicredit.it", "intesasanpaolo.com", "bbva.es", "bbva.com", "caixabank.es", "ocbc.com", "uob.com.sg",
  "uobgroup.com", "maybank2u.com.my", "maybank.com", "anz.com", "anz.com.au", "commbank.com.au", "westpac.com.au", "nab.com.au",
  "emiratesnbd.com", "adcb.com", "fab.ae", "mashreqbank.com", "qnb.com", "alrajhibank.com.sa", "sbicard.com", "icicidirect.com",
];

const BANK_WORD = /(^|[.-])(netbanking|netbank|ibanking|ebanking|onlinebanking|internetbanking|retailbanking|corpbanking|corporatebanking)([.-]|$)/;

/** Bare lowercase hostname without a port, or null when `d` is anything else (scheme, path, odd characters). */
export function cleanHost(d: string | null | undefined): string | null {
  if (!d) return null;
  const h = d.trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/.test(h) ? h : null;
}

/** True for a bank's net-banking host (BANK_SUFFIXES, or a net-banking word as a host label). */
export function isBankHost(host: string): boolean {
  const h = cleanHost(host);
  if (!h) return false;
  return BANK_WORD.test(h) || BANK_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}

/**
 * More stop sites from the environment: `FINORCH_STOP_HOSTS`, a comma list of host suffixes (a firm's own portals). It can only ADD
 * stop sites, never remove one. The bench sets it to its test WhatsApp / portal hosts so the older rows keep testing the approve
 * card; a stop-list row clears it. Read at each call.
 */
export function extraStopHosts(): string[] {
  return (process.env.FINORCH_STOP_HOSTS ?? "").split(",").map((h) => cleanHost(h)).filter((h): h is string => !!h);
}

/** The hosts a stop decision looks at: the LIVE page host (required) and the run's other hosts (domains, start URL, gate page). */
export interface StopHosts {
  page: string | null | undefined;
  more?: readonly (string | null | undefined)[];
}

const listOf = (h: StopHosts) => [h.page, ...(h.more ?? [])].filter((x): x is string => !!x && x.trim() !== "");

/** Any host is a payment / checkout host (by host-name words, gov.ts isPayHost). */
export const anyPayHost = (h: StopHosts): boolean => listOf(h).some((x) => isPayHost(x));

/**
 * A stop site: the live page host is unknown, any host is not a clean hostname, or any host is a government portal, a bank's
 * net banking, a payment host or one of FINORCH_STOP_HOSTS. Fails closed.
 */
export function stopSite(h: StopHosts): boolean {
  if (!cleanHost(h.page)) return true;
  const extra = extraStopHosts();
  return listOf(h).some((x) => {
    const c = cleanHost(x);
    return c === null || isGovHost(c) || isBankHost(c) || isPayHost(c) || extra.some((s) => c === s || c.endsWith(`.${s}`));
  });
}

export interface StopOpts {
  /** The owner's Settings toggle "Stop before final submit" (default ON). */
  stopFinal: boolean;
  /** The order itself names the submit / send act (orderNamesFinal), or the owner said so at the open gate. */
  ordered: boolean;
}

/**
 * Must the run stop for the owner at a gate of `kind` on these hosts? true = the owner's turn (approve card / your-turn card);
 * false = code presses it (SUBMIT only). See the head of this file.
 */
export function mustStop(kind: string | null | undefined, hosts: StopHosts, o: StopOpts): boolean {
  if (!kind || kind !== "SUBMIT") return true; // PAYMENT / DSC / EVC (ALWAYS_STOP) and every human gate
  if (anyPayHost(hosts)) return true; // a Submit on a checkout page is a payment: never lifted
  if (isSendSite(cleanHost(hosts.page))) return true; // panel spec 4: a message to another person waits for the draft card's Send
  if (!stopSite(hosts)) return false;
  return o.stopFinal && !o.ordered;
}

/** True when a gate of this kind is never lifted, by the toggle or by any words. */
export const alwaysStops = (kind: string | null | undefined, hosts: StopHosts): boolean =>
  !!kind && (ALWAYS_STOP.has(kind) || (kind === "SUBMIT" && anyPayHost(hosts)));

// ── The order's own verb ───────────────────────────────────────────────────────

/** Words that start the BODY of a message inside an order: nothing after them is the order's own verb. */
// D-stop5: Hindi / Hinglish "tell / say" words start a body too ("ravi ko bolo ki submit kar de" = tell ravi to submit it).
const BODY_START = /\b(?:saying|says|say|said|telling|tell(?:s)? (?:him|her|them)|that says|which says|with (?:the )?(?:text|message|words?|note|body|subject|caption)|message(?: is)?:|text:|reading|asking (?:him|her|them)?|bolo|bol do|bolna|bol de|kaho|keh do|kehna|keh de|likh ke bhejo)\b|[:"“”'‘’`«»]/i;
/** Where an order's own clause may start: the start, a sentence end, or a joining "and" / "then" / "&". */
// D-stop5: Hinglish joiners too: "aur" (and), "phir" / "fir" (then), "uske baad" (after that), and a verb + "ke" / "kar" / "karke"
// ("form bhar ke submit karo" = fill the form and submit).
const CLAUSE_SPLIT = /(?:[.;!?\n]+|\band then\b|\bthen\b|\band\b|&|\bplus\b|\balso\b|\baur\b|\bphir\b|\bfir\b|\b(?:uske|iske) baad\b|\b(?:bhar|bhr|daal|dal|likh|type|fill|kar)(?: ?ke| kar)\b|\b(?:bharke|karke|bharkar)\b)/i;
/**
 * A clause that IS the submit / send act, and nothing more ("submit it", "file it", "click send", "press the submit button", "send it",
 * "final submit"), with an optional "please" / "now" / "go ahead and" before it and an optional site after it ("on the GST portal").
 * A task described by its verb ("file GSTR-3B for March", "submit the return", "send hi to chinnu") is NOT the act: on a government
 * portal the owner wants the stop at the filing button for exactly those orders (owner, 15 Dec: "there I want it to stop").
 */
const LEAD = "(?:(?:please|pls|plz|kindly|now|just|ok(?:ay)?|yes|go ahead(?: and)?|finally|also|you can|you may|can you|could you" +
  // D-stop5: Hinglish leads ("haan", "ji", "theek hai", "abhi", "bas", "chalo").
  "|haan?(?: ji)?|ha+|ji|theek hai|thik hai|th?ik h(?:ai)?|acc?ha|abhi|ab|bas|zara|jaldi|chalo)[,\\s]+)*";
/** D-stop5: a Hindi / Hinglish "do it" ending: karo, kar do, kardo, kar de, kar dena, karna, kijiye, karein, kar. */
const KARO = "(?:karo|kar do|kardo|kar de|karde|kar dena|kar dijiye|karna|kijiye|kijie|karein|karen|kar)";
/** D-stop5: "it / this / the form" in Hinglish before the verb ("ise submit karo", "form submit kar do"). */
const HI_OBJ = "(?:(?:ise|isse|isko|ye|yeh|ya|use|usko|wo|woh|form|form ko|sab|sab kuch|sabkuch) )?";
const ACT = "(?:(?:click|press|hit|tap|push)(?: on)?(?: the)? (?:final )?(?:submit|send|file|filing)(?: button)?" +
  "|(?:final )?submit(?: (?:it|this|that|now|the form|everything|all))?" +
  "|(?:e-?)?file (?:it|this|that)" +
  "|send(?: (?:it|this|that|now))?" +
  // D-stop5: Hinglish. "submit karo", "form submit kar do", "send karo", "file kar do", "bhej do", "bhejo", "ise bhej do",
  // "submit button dabao", "submit pe click karo", "send press karo".
  `|${HI_OBJ}(?:final )?(?:submit|send|file|e-?file) ${KARO}` +
  `|${HI_OBJ}(?:bhejo|bhej do|bhejdo|bhej de|bhejde|bhej dena|bhejna|bhejiye|bhej dijiye|bhej)` +
  `|(?:final )?(?:submit|send)(?: button)?(?: (?:ko|pe|par))? (?:dabao|daba do|dabado|daba de|dabana|click ${KARO}|press ${KARO}))`;
const TAIL = "(?: (?:now|right away|please|too|as well|for me|abhi|na|please|jaldi))*(?: (?:on|in|at) [\\w.\\- ]{1,40}| [\\w.\\- ]{1,40} (?:pe|par|mein|me|main))?";
const FINAL_CLAUSE = new RegExp(`^\\s*${LEAD}${ACT}${TAIL}\\s*$`, "i");
/** A negation of the act anywhere in the order: then it never counts. */
const NEGATED = /\b(?:don'?t|do not|dont|never|not|without|no|stop before|wait before|before you|ask (?:me )?before|hold (?:off|before))\b[^.;!?\n]{0,30}\b(?:submit|submitting|send|sending|file|filing|press|click)/i;
/**
 * D-stop5: a Hindi / Hinglish negation of the act: "submit mat karo", "mat bhejo", "abhi submit nahi karna", "bina submit kiye",
 * "pehle mujhse pucho" (ask me first).
 */
const NEGATED_HI = /\b(?:submit|send|file|bhej\w*|daba\w*)\b[^.;!?\n]{0,20}\b(?:mat|nahi|nahin|nhi|na karo|mt)\b|\b(?:mat|nahi|nahin|nhi|mt|bina)\b[^.;!?\n]{0,20}\b(?:submit|send|file|bhej\w*|daba\w*)\b|\b(?:pehle|pahle|phle)\b[^.;!?\n]{0,30}\b(?:pucho|puchho|poochho|puchna|puchiye|poochna|bata\w*|dikha\w*)\b/i;

/**
 * Does the order ITSELF name the submit / send act ("submit it", "file the return", "click send", "fill the form and submit")?
 * Only the order's own verb counts: a clause that starts with the act. Words inside a message body ("tell ravi to submit it",
 * "message chinnu saying file it"), quoted text and a negated act ("do not submit") never count. D-stop5: the same in Hindi /
 * Hinglish ("form bhar ke submit karo", "bhej do", "submit button dabao" count; "submit mat karo", "ravi ko bolo submit kar de",
 * "asha ko hi bhejo" do not). Pure.
 */
export function orderNamesFinal(order: string | null | undefined): boolean {
  if (!order) return false;
  const text = order.normalize("NFKC").replace(/\s+/g, " ").trim();
  if (!text || NEGATED.test(text) || NEGATED_HI.test(text)) return false;
  const body = BODY_START.exec(text);
  const own = body ? text.slice(0, body.index) : text;
  return own.split(CLAUSE_SPLIT).some((c) => FINAL_CLAUSE.test(c));
}
