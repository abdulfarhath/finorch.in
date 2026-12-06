/**
 * M5 C4 / C6 (owner, 6 Dec 2026: "like Claude Code: when it needs me it shows ONE button saying 'sign in'"): the
 * words of a hand-off card and the run card's working line. Pure (no React, no DB), so the renderers, the server and
 * root `tsx --test` share it. Intents and hosts only: never a value (R2/R3).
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

export type HandoffWords = {
  /** The ONE primary button: what the user did ("I signed in"). Pressing it = the existing `continue`. */
  button: string;
  /** One short line above it: what to do, where. */
  line: string;
};

/** C4: the words of a hand-off card from its gate kind and the run's host. Unknown kinds (stuck, BLOCKED): "done". */
export function handoffWords(kind: string, site: string | null | undefined): HandoffWords {
  const s = siteName(site);
  const then = "in the tab, then press the button.";
  switch (KIND_ALIAS[kind] ?? kind) {
    case "LOGIN": return { button: "I signed in", line: `Sign in to ${s} ${then}` };
    case "OTP": return { button: "I entered the code", line: `Enter the code on ${s} ${then}` };
    case "AADHAAR": return { button: "I entered the code", line: `Enter the Aadhaar OTP on ${s} ${then}` };
    case "CAPTCHA": return { button: "captcha done", line: `Fill the captcha on ${s} ${then}` };
    case "PAYMENT": return { button: "I paid", line: `Pay on ${s} ${then}` };
    case "SUBMIT":
      return SEND_SITES.test((site ?? "").toLowerCase())
        ? { button: "I pressed Send", line: `Press Send on ${s} ${then}` }
        : { button: "I submitted", line: `Submit on ${s} ${then}` };
    case "DSC": return { button: "done", line: `Sign with your DSC on ${s} ${then}` };
    case "EVC": return { button: "done", line: `Verify with EVC on ${s} ${then}` };
    case "GSK": return { button: "done", line: "Finish the GSK visit step, then press the button." };
    case "REVIEW": return { button: "done", line: `Check the fields on ${s} ${then}` };
    default: return { button: "done", line: `Do it on ${s} ${then}` };
  }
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
