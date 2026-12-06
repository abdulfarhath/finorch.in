/**
 * Copy of apps/web/src/components/templates/handoff.ts (M5 C4 / C6): the hand-off button words and the working line,
 * so the side panel says the same as the app's chat. The extension does not import from apps/web; the test
 * handoff-words.test.ts checks this copy against the app's file, so a change there fails the test until it is
 * copied here too. Intents and hosts only: never a value (R2/R3).
 */

/** Sites by their own name; any other host shows as itself without "www.". */
const SITE_NAMES: readonly [RegExp, string][] = [
  [/(^|\.)whatsapp\.com$/, "WhatsApp"],
  [/^mail\.google\.com$/, "Gmail"],
  [/(^|\.)google\.com$/, "Google"],
  [/(^|\.)youtube\.com$/, "YouTube"],
  [/^outlook\.(live|office|office365)\.com$/, "Outlook"],
  [/(^|\.)telegram\.org$/, "Telegram"],
  [/(^|\.)gst\.gov\.in$/, "the GST portal"],
  [/(^|\.)incometax\.gov\.in$/, "the income tax portal"],
  [/(^|\.)mca\.gov\.in$/, "the MCA portal"],
];

/** Mail and message sites: there the final submit is a "Send" button (D-108: the user presses it). */
const SEND_SITES = /(^|\.)(whatsapp\.com|mail\.google\.com|outlook\.(live|office|office365)\.com|telegram\.org|slack\.com|messenger\.com|discord\.com|teams\.microsoft\.com|mail\.yahoo\.com|proton\.me)$/;

/** A mail or message site: its final submit is "Send". */
export const isSendSite = (host: string | null | undefined): boolean => SEND_SITES.test((host ?? "").toLowerCase());

/** "WhatsApp" for web.whatsapp.com; "example.org" for www.example.org; "the site" when unknown. */
export function siteName(host: string | null | undefined): string {
  const h = (host ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (!h) return "the site";
  const known = SITE_NAMES.find(([re]) => re.test(h));
  if (known) return known[1];
  const bare = h.replace(/^www\./, "");
  return bare.length > 30 ? `${bare.slice(0, 29)}…` : bare;
}

/** Gate kinds (packages/shared gateKind, the your_turn Checkpoint, hand-over kinds) to one word set. */
const KIND_ALIAS: Record<string, string> = { AADHAAR_OTP: "AADHAAR", GSK_VISIT: "GSK" };

/** Sites whose sign-in is a QR code scanned with the phone: no login to fill, no captcha. */
const QR_SITES = /(^|\.)(whatsapp\.com|telegram\.org)$/;

export type HandoffWords = {
  /** The ONE primary button: what the user did ("signed in"). Pressing it = the existing `continue`. */
  button: string;
  /** ONE sentence: what to do, in the site (by its name). */
  line: string;
};

/**
 * M12 J5 (owner: "like a Claude Code agent: it fills the login, shows me one card [signed in]"): one sentence and one
 * button per hand-off kind. LOGIN assumes the code filled the login (J4); a QR sign-in site gets its own words.
 * SUBMIT keeps its D-108 words (field review uses them). Unknown kinds (stuck, BLOCKED): "done".
 */
export function handoffWords(kind: string, site: string | null | undefined): HandoffWords {
  const s = siteName(site);
  const host = (site ?? "").toLowerCase();
  switch (KIND_ALIAS[kind] ?? kind) {
    case "LOGIN":
      return QR_SITES.test(host)
        ? { button: "signed in", line: `Scan the QR code to sign in to ${s}.` }
        : { button: "signed in", line: `I filled your login. Type the captcha and press Login in ${s}.` };
    case "CAPTCHA": return { button: "captcha done", line: `Type the captcha in ${s}.` };
    case "OTP": return { button: "OTP done", line: `Type the OTP you got in ${s}.` };
    case "AADHAAR": return { button: "OTP done", line: `Type the Aadhaar OTP you got in ${s}.` };
    case "PAYMENT": return { button: "paid", line: `Pay in ${s}. I never pay.` };
    case "SUBMIT":
      return isSendSite(host)
        ? { button: "I pressed Send", line: `Press Send in ${s}.` }
        : { button: "I submitted", line: `Submit in ${s}.` };
    case "DSC": return { button: "done", line: `Sign with your DSC in ${s}.` };
    case "EVC": return { button: "done", line: `Verify with EVC in ${s}.` };
    case "GSK": return { button: "done", line: "Finish the GSK visit step." };
    case "REVIEW": return { button: "done", line: `Check the fields in ${s}.` };
    default: return { button: "done", line: `Do this step in ${s}.` };
  }
}

/**
 * D-core2-2d (D-cc2): the side panel at an approve gate (the chat shows "Click Send?" [Yes] [No]): the same question,
 * and the main button is [Yes] (FINORCH clicks only after it; "No" and other words are the chat's).
 */
export function approveWords(site: string | null | undefined): HandoffWords {
  const s = siteName(site);
  return isSendSite((site ?? "").toLowerCase())
    ? { button: "Yes, click Send", line: `Click Send in ${s}? Press Yes and FINORCH clicks it. To change something, answer in the chat.` }
    : { button: "Yes, click Submit", line: `Click Submit in ${s}? Press Yes and FINORCH clicks it. To change something, answer in the chat.` };
}

/**
 * M8 F6: chat words for a hand-off. They never send the user to the extension side panel: the step is done in the
 * site's tab and the button is the one on the card in this chat ("Do it in the WhatsApp tab, then press “done” here.").
 */
export function handoffChatLine(site: string | null | undefined, button: string): string {
  const name = siteName(site).replace(/^the /, "");
  return `Do it in the ${name} tab, then press “${button}” here.`;
}

/**
 * M10 I5: the chat line when the extension saw a LOGIN / OTP / CAPTCHA gate finished on the page and the run went on
 * by itself (the gate's button stays as a fallback while it waits). Other kinds never go on by themselves.
 */
export function autoGoOnWords(kind: string): string {
  if (kind === "LOGIN") return "I see you're signed in. Going on.";
  if (kind === "OTP") return "I see the code went through. Going on.";
  if (kind === "CAPTCHA") return "I see the captcha is done. Going on.";
  return "Going on.";
}

const WORKING_MAX = 60;
/** A session value name, with or without the explorer's [ ] tag. Dropped: the line names no value and no value name. */
const SESSION_TAG = /\[?\b(session|file)\.[a-z0-9_]+\]?/gi;
/** First words that are not a verb: the line then says "working on …". */
const NOT_VERB = new Set(["the", "a", "an", "your", "my", "this", "that", "next", "new"]);
const IRREGULAR: Record<string, string> = {
  see: "seeing", be: "being", submit: "submitting", admit: "admitting", commit: "committing", begin: "beginning",
};

/** "search" -> "searching", "type" -> "typing", "stop" -> "stopping", "tie" -> "tying". */
function ing(w: string): string {
  if (w.endsWith("ing") && w.length > 4) return w;
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.endsWith("ie")) return `${w.slice(0, -2)}ying`;
  if (/(ee|ye|oe)$/.test(w)) return `${w}ing`;
  if (w.endsWith("e") && w.length > 2) return `${w.slice(0, -1)}ing`;
  // One short syllable ending consonant-vowel-consonant doubles the last letter (stop, tap, log, run, chat).
  if (/^[^aeiou]*[aeiou][^aeiouwxy]$/.test(w)) return `${w}${w.at(-1)}ing`;
  return `${w}ing`;
}

/**
 * C6: one short present-tense line from the step's intent while a run works: "search chinnu" -> "searching chinnu…".
 * A session tag ([session.x]) is dropped. At most 60 characters, always ending in "…".
 */
export function workingLine(intent: string): string {
  const text = intent.replace(SESSION_TAG, " ").replace(/\s+/g, " ").replace(/[\s.…,;:!-]+$/, "").trim();
  if (!text) return "working…";
  const [first = "", ...rest] = text.split(" ");
  const w = first.toLowerCase();
  const line = NOT_VERB.has(w) || !/^[a-z]+$/.test(w) ? `working on ${text}` : [ing(w), ...rest].join(" ");
  return line.length + 1 > WORKING_MAX ? `${line.slice(0, WORKING_MAX - 1).trimEnd()}…` : `${line}…`;
}

/**
 * Owner 6 Dec 2026 ("like Claude, it should say it is working, some show-off words"): while a run works, the card's
 * working line shows the step it is on, then these words in turn (code-made, no AI tokens). Plain and short.
 */
export const WORKING_WORDS = [
  "Orchestrating…", "Reading the page…", "Clicking with care…", "Checking twice…", "Finding the right button…",
  "Doing the boring part for you…", "Keeping your data private…", "Moving fast, carefully…", "Automating the web…",
  "Almost there…",
] as const;

/** The working line at tick `n` (every 2.5 s): the current step on even ticks, a working word on odd ticks. */
export function workingWord(now: string | null | undefined, n: number): string {
  const word = WORKING_WORDS[Math.floor(n / 2) % WORKING_WORDS.length]!;
  if (!now) return n === 0 ? "starting…" : word;
  return n % 2 === 0 ? workingLine(now) : word;
}
