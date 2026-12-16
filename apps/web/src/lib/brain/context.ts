/**
 * M10 I1: the brain's input, built by code from words only (DECISIONS_LOG D-brain1). Pure: no DB, no AI, so
 * the root `tsx --test` runs it. The DB loader that fills `BrainFacts` is lib/brain/load.ts.
 *
 * PRIVACY (R2, R3): every text that goes into the prompt passes `blind` (PII shapes, digit runs, secret-looking
 * words, a stored session value -> hidden). Values the user typed in plain chat are swapped for their NAME
 * (`typedValues`, I4) before anything else sees the message. The prompt holds names, labels and step intents only.
 */
import { findPii, maskPii, scanPii } from "@orchesh/ai-proxy";
import { AI_CREDIT_TERMS, RUN_CREDITS_TERMS, PHONE_APP_WORDS } from "@orchesh/shared";
import { hintHasSecret, hintHasValue } from "../engine/hints";
import { plain } from "../live-panel";

export type IsValue = (words: string) => boolean;

/** One line of the chat so far: the user's words or the assistant's line (a card in one line). */
export type BrainTurn = { role: "user" | "assistant"; text: string };

/** What a waiting run waits for: names and labels only. */
type BrainWait =
  | { kind: "gate"; gate: string; /** Live run 8: a SETUP wait's cause marker (wait-kind.ts setupStep, e.g. "~setup:open"). */ step?: string }
  | { kind: "value"; items: { name: string; label: string }[] }
  | { kind: "stuck"; intent: string }
  | { kind: "review" }
  | { kind: "away"; host: string }
  | { kind: "rule"; host: string };

export type BrainRun = {
  status: string;
  mode: string;
  phase?: string;
  /** Intents of the steps done, oldest first (max 8). */
  done: string[];
  /** CORE3-VALS: the last step saved, named by code (op, value label, element label): the fact to state when the run stops. */
  lastStep?: string;
  /** The step in hand now (the explorer's reason for its act in flight). */
  current?: string;
  /** CORE3 A3c: code fields only (never the explorer's free-text reason): failed tries on the step and the act's op word. */
  tries?: number;
  op?: string;
  waitingFor?: BrainWait;
  /** User guidance the hands keep for the next steps. */
  hints?: string[];
  /** D-rev10: the run's page has a password / secret field (pageHasSecret). Code only: never in the prompt. */
  secretField?: boolean;
  /** Live run 5: code saw the site refuse this browser (a bot wall, editing blocked) and stopped the run (code word only). */
  refused?: "bot_wall" | "edit_blocked" | "no_playback" | "site_error";
  /** Live run 7: a done run's last page: its host and main heading (public page text, untrusted; end-page.ts). */
  endPage?: { host: string; heading?: string; query?: string[]; answered?: true };
  /**
   * Live run 10 (docs-three-pages): what the run READ (its extract cards' answers, oldest first; each answer is label + value
   * pairs of public page text already shown to the owner). Code only: never in a prompt; code's done line lists it (readLine).
   */
  reads?: { label: string; value: string }[][];
};

export type BrainEventKind = "stuck" | "value" | "gate" | "done" | "failed";

export type BrainFacts = {
  turns: BrainTurn[];
  goal: string | null;
  site: string | null;
  run: BrainRun | null;
  rules: string[];
  /** Value NAMES the user gave in this message (I4). */
  gave?: string[];
  event?: BrainEventKind;
  /** M12 J9: the rolling summary of the chat's older turns (chat_task_state.brain_summary), scrubbed again here. */
  summary?: string | null;
  /** M12 J7: the goal of this chat's parked run (paused for a side task), or null. */
  parked?: string | null;
  /** C1 (D-conn1): tools of the apps the user connected (names, kinds, descriptions; `untrusted`: from a custom MCP server). */
  connectors?: BrainConnectorTool[];
  /**
   * Q7 (quality mode only; the loader sets these, so with quality OFF they are undefined and the request is today's):
   * `full`: the whole chat is in `turns` (trimmed oldest-first to QUALITY_CHAT_CHARS here); `skill`: the NAME of the saved
   * skill in play (a label, never a value); `repeat`: the run's repeat count (a whole number 1..20).
   */
  full?: boolean;
  skill?: string | null;
  repeat?: number | null;
};

export type BrainConnectorTool = { name: string; kind: string; description: string; app: string; untrusted: boolean };

/** Last chat turns the brain reads. */
export const BRAIN_TURNS = 12;
/** Q7: the most chat rows read in quality mode (the character budget trims further). */
export const QUALITY_CHAT_ROWS = 1000;
/** Q7: the character budget of the chat history in quality mode (about 15k tokens: far above a normal chat, well below the context limit). */
export const QUALITY_CHAT_CHARS = 60_000;
const LINE_MAX = 240;
const MESSAGE_MAX = 400;

/** The stored user message when it looked like a password or a code (never kept, never sent). */
export const SECRET_NOT_KEPT = "(Message not kept: it looked like a password or a code.)";
/** D-rev10: the one honest line when a short message was typed while a login / OTP / captcha waits. */
export const SECRET_IN_CHAT = "I did not keep that: it looks like a password or code. Type it in the site tab, not here.";

/** The words a hidden text becomes. */
export const HIDDEN_SECRET = "(hidden: it looked like a password or a code)";
export const HIDDEN_VALUE = "(hidden: it held a saved value)";

/** PII kind (scan.ts) -> the session value name a typed value is kept as (I4). */
const PII_NAME: Readonly<Record<string, string>> = {
  pan: "session.pan", gstin: "session.gstin", aadhaar: "session.aadhaar", mobile: "session.mobile",
  email: "session.email", ifsc: "session.ifsc", account: "session.bank_account",
};
/** Plain label of a PII kind, for the user's own (masked) message and the reply. */
const PII_LABEL: Readonly<Record<string, string>> = {
  pan: "PAN", gstin: "GSTIN", aadhaar: "Aadhaar", mobile: "mobile number", email: "email", ifsc: "IFSC", account: "bank account number",
};

/**
 * Live run 5: the value names whose kind the user's words named but the chat did not keep ("[hidden email]" in the brain's
 * copy of an order, `typedValues`). Names only (`session.email`): a run must ask for such a value, never put the user's own
 * profile value of that kind in its place.
 */
export function hiddenValueNames(text: string): string[] {
  return Object.keys(PII_LABEL).filter((k) => text.includes(`[hidden ${PII_LABEL[k]}]`) && PII_NAME[k]).map((k) => PII_NAME[k]!);
}

/** D-order7: the PII value names an order holds as kept tags ("email [session.email]"). Names only. */
export function orderTaggedNames(text: string): string[] {
  return Object.values(PII_NAME).filter((n) => text.includes(`[${n}]`));
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/**
 * D-pop7a: words that make a short digit run in the USER'S ORDER an amount, a limit or a year, not a value: a currency
 * mark or limit word right before it ("under 3000", "₹2500", "budget of 15000", "between 2000 and 3000", "in 2024"),
 * or a currency word right after it ("3000 rupees", "4500/-"). Positive evidence only: a bare digit run stays masked.
 */
const AMOUNT_BEFORE = /(?:(?:^|[^\p{L}])(?:under|below|above|over|less\s+than|more\s+than|cheaper\s+than|up\s*to|upto|max(?:imum)?|min(?:imum)?|at\s+(?:most|least)|budget(?:\s+(?:of|is))?|within|price[ds]?(?:\s+(?:of|at|is|below|under|above))?|costs?(?:\s+(?:of|is))?|around|about|between|from|top|first|last)\s*[:=]?\s*(?:₹|rs\.?|inr|\$|usd|€|£)?|₹|(?:^|[^\p{L}])(?:rs\.?|inr|usd)|\$|€|£)\s*$/iu;
const AMOUNT_AFTER = /^\s*(?:₹|rs\b|rupees?\b|inr\b|\/-|bucks\b|dollars?\b|usd\b|k\b)/i;
/** "2000 and 3000", "2000-3000", "2000 to 3000": a range; its second number is kept only when its first one is. */
const RANGE_BEFORE = /(?<!\d)(\d{1,7})\s*(?:-|–|to|and)\s*(?:₹|rs\.?|\$)?\s*$/i;
const YEAR_BEFORE = /(?:^|[^\p{L}])(?:in|for|of|since|during|before|after|until|till|year|fy|ay)\s*$/iu;
/** D-sites: app names that stand for a phone number (site-notes/words.ts), as alternatives of a pattern. */
const PHONE_APPS = PHONE_APP_WORDS.join("|");
/** A line that names a secret or an id keeps no digit run at all (an OTP or PIN is never let through as an "amount"). */
const SECRET_NEAR = new RegExp(`(?<![\\p{L}])(?:otp|one[- ]time|pass(?:word|code|wd)?|pwd|m?pin|tpin|cvv|cvc|captcha|code|card|account|a\\/c|acct|aadhaa?r|pan|ifsc|mobile|phone|${PHONE_APPS}|call)(?![\\p{L}])`, "iu");

/** D-pop7a: true when the run at `at` is an amount / limit / range end / year by the words around it (see AMOUNT_BEFORE). */
function markedAmount(t: string, at: number, run: string): boolean {
  const before = t.slice(Math.max(0, at - 40), at);
  const after = t.slice(at + run.length, at + run.length + 12);
  // a digit group or a mask just after ("4111 1111 …", "1234-5678-…"); a range's dash ("2000-3000") is fine
  if (/^\s?[\d[]/.test(after) || /^-\d+-/.test(after)) return false;
  if (AMOUNT_BEFORE.test(before)) return true;
  const range = RANGE_BEFORE.exec(before);
  if (range && markedAmount(t, at - before.length + range.index, range[1]!)) return true;
  if (/[\d\]][\s.,-]?$/.test(before)) return false; // a digit group or a mask just before
  if (AMOUNT_AFTER.test(after)) return true;
  return /^(?:19|20)\d{2}$/.test(run) && YEAR_BEFORE.test(before);
}

/**
 * D-pop7a: the digit runs of 4+ in a text become `[number]`, except, in the user's own order (`order`), a short (4-7
 * digit) amount, limit, range end or year the order's words mark as such. A run that touches another digit group or a
 * mask ("4111 1111 …", "[hidden] 1111") and every run in a line that names a secret or an id stays masked. PII shapes
 * are cut before this (maskPii), so a phone, PAN, Aadhaar, card or bank number never reaches it.
 */
export function maskDigitRuns(t: string, order = false): string {
  const keepAny = order && !SECRET_NEAR.test(t);
  return t.replace(/\d{4,}/g, (run, at: number) => (keepAny && run.length <= 7 && markedAmount(t, at, run) ? run : "[number]"));
}

/**
 * A text made safe for the prompt: PII shapes -> `[hidden]`, digit runs of 4+ -> `[number]` (D-pop7a: in the user's own
 * order (`order`) a marked amount / limit / year stays, see maskDigitRuns); then the whole line is hidden when it still
 * looks like a secret (password / OTP words, mixed tokens) or holds a stored session value. `[session.x]` tags are kept.
 */
export function blind(text: string, isValue?: IsValue, max = LINE_MAX, order = false): string {
  let t = oneLine(text);
  if (!t) return "";
  t = maskDigitRuns(maskPii(t, () => "[hidden]"), order);
  // Tags are names, not values: checked without them, so "[session.pan]" never reads as a mixed secret token.
  const bare = t.replace(/\[session\.[a-z0-9_]+\]/g, " ");
  if (hintHasSecret(bare)) return HIDDEN_SECRET;
  if (isValue && hintHasValue(bare, isValue)) return HIDDEN_VALUE;
  if (scanPii([bare]).length) return "[hidden]"; // fail closed: a shape maskPii did not cut
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** D-rev10: words that name each PII kind in a claim ("my PAN is …", "use mobile …"). */
const KIND_WORDS: Readonly<Record<string, string>> = {
  pan: "pan(?:\\s+(?:number|no|card))?",
  gstin: "gstin|gst(?:\\s+(?:number|no|id))?",
  aadhaar: "aadhaa?r(?:\\s+(?:number|no))?",
  mobile: `mobile|phone|cell|${PHONE_APPS}|number`,
  email: "e-?mail|mail(?:\\s+id)?",
  ifsc: "ifsc(?:\\s+code)?",
  account: "(?:bank\\s+)?account|a/c|acct",
};
const CLAIM_LEAD = "(?:(?:my|our)(?:\\s+(?:own|registered|new|personal|correct|current|business|company))?|(?:use|save|set|update|change|keep|store|remember|take)(?:\\s+(?:my|our|the|this))?)";

/**
 * D-rev10 (review bug 2): true when the words just before a typed value claim it for the user ("my PAN is",
 * "my mobile number:", "use PAN", "save my email"). "mail the invoice to ca@firm.in" or "msg 9876543210 hi" is not a
 * claim: that value is somebody else's or a message part, so it is masked but never saved.
 */
export function claimsValue(before: string, kind: string): boolean {
  const words = KIND_WORDS[kind];
  if (!words) return false;
  const tail = before.replace(/\bno\./gi, "no").split(/[.!?;\n]/).pop() ?? "";
  return new RegExp(`\\b${CLAIM_LEAD}\\s+(?:${words})\\b[^.!?;,\\n]{0,20}$`, "i").test(tail);
}

/**
 * D-order7 (amends D-rev10): the field words that, written right before a value in an order, name the field it goes in
 * ("email test.user@example.com", "email: x", "phone 98…"). Email and mobile only: a PAN, Aadhaar, GSTIN, IFSC, card or
 * bank number keeps D-rev10's rules (claim words or an open ask), and a password / OTP is never typed in chat at all.
 * Bare "mail" / "chatapp" / "number" are not field words: "mail ca@firm.in the bill" and "chatapp 98… hi" stay masked.
 */
const FIELD_WORDS: Readonly<Record<string, string>> = {
  email: "e-?mail(?:\\s+(?:id|address))?|mail\\s+id",
  mobile: "(?:mobile|phone|cell|contact)(?:\\s+(?:number|no))?",
};

/**
 * D-order7: true when the words just before a typed value end with a field name for its kind ("fill name Test User,
 * email ", "email: ", "phone number - "). Such a value is claimed for THIS order's run only (`runOnly`): never the
 * profile, never shown in clear. Only email and mobile (FIELD_WORDS).
 */
export function namesField(before: string, kind: string): boolean {
  const words = FIELD_WORDS[kind];
  if (!words) return false;
  return new RegExp(`(?:^|[^\\p{L}\\p{N}])(?:${words})\\s*(?:[:=\\-–]|\\bis\\b)?\\s*$`, "iu").test(before);
}

/** `runOnly` (D-order7): the order named the field right before the value; kept for this order's run only. */
type TypedValue = { name: string; value: string; label: string; runOnly?: true };

/**
 * D-order8 (amends D-order7): an order that holds ONE email address and no field word before it ("<form site> textbox Test User
 * test.user@example.com submit", "send hi to asha rao asha.rao@example.com", "to Asha Rao (asha.rao@example.com)") gives
 * that email to THIS order's run only, like D-order7. Email only (never a mobile, PAN, Aadhaar, card, bank number, OTP or
 * password). Not when a run is open (a message mid-run never replaces the run's email unasked), not when the order holds
 * two or more emails (which one is whose is not known), and not for a message that is only the email (no order: today's
 * rule, kept only when an open value ask names it): an order has ORDER_WORDS letter words outside the email.
 */
const ORDER_WORDS = 2;
export function orderGivesEmail(raw: string, hits: readonly { kind: string; match: string; index: number }[], runOpen: boolean): boolean {
  if (runOpen) return false;
  const emails = hits.filter((h) => h.kind === "email");
  if (emails.length !== 1) return false;
  const rest = maskPii(raw, () => " ");
  return (rest.match(/\p{L}{2,}/gu) ?? []).length >= ORDER_WORDS;
}

/**
 * I4: values typed in plain chat ("my PAN is ABCDE1234F"). `found` = the values to keep (name + value, for the vault
 * only): a value is kept only when the user's words claim it (`claimsValue`), or an open value ask names it and the
 * session has no value of that name yet (`o.asked`, `o.filled`: names only). Every other PII shape is masked and
 * never saved. `render(saved)` builds the texts from what the vault really took (`saved` = submitMissingData's
 * `filled`): `forBrain` = each saved value as its tag ("my PAN is [session.pan]"), a value not saved as
 * "[hidden PAN]"; `forChat` = the thread copy ("my PAN is •••• (saved as PAN)", a value not saved as "••••").
 */
export function typedValues(raw: string, o: { asked?: ReadonlySet<string>; filled?: ReadonlySet<string>; runOpen?: boolean } = {}): {
  found: TypedValue[];
  render(saved: readonly string[]): { forBrain: string; forChat: string };
} {
  const hits = findPii(raw);
  const found: TypedValue[] = [];
  // D-order8: the order's one email, with no field word before it, is this run's too (orderGivesEmail).
  const oneEmail = orderGivesEmail(raw, hits, !!o.runOpen);
  let from = 0;
  for (const h of hits) {
    const name = PII_NAME[h.kind];
    const before = raw.slice(from, h.index);
    const claimed = claimsValue(before, h.kind);
    from = h.index + h.match.length;
    if (!name || found.some((f) => f.name === name)) continue;
    const asked = !!o.asked?.has(name) && !o.filled?.has(name); // never overwrite a filled value without the claim words
    if (claimed || asked) found.push({ name, value: h.match.trim(), label: PII_LABEL[h.kind] ?? "value" });
    // D-order7: "email test.user@example.com" in an order: this run's value only (the caller never saves it to the profile).
    else if (namesField(before, h.kind) || (oneEmail && h.kind === "email")) found.push({ name, value: h.match.trim(), label: PII_LABEL[h.kind] ?? "value", runOnly: true });
  }
  const render = (saved: readonly string[]) => {
    const kept = new Set(saved.filter((n) => found.some((f) => f.name === n)));
    const isKept = (k: string) => !!PII_NAME[k] && kept.has(PII_NAME[k]!);
    // D-order7: a run-only value stays "••••" in the thread exactly as before (no "saved as": it is not saved for the user).
    const runOnly = (k: string) => !!PII_NAME[k] && found.some((f) => f.name === PII_NAME[k] && f.runOnly);
    return {
      forBrain: maskPii(raw, (k) => (isKept(k) ? `[${PII_NAME[k]}]` : `[hidden ${PII_LABEL[k] ?? "value"}]`)),
      forChat: maskPii(raw, (k) => (isKept(k) && !runOnly(k) ? `•••• (saved as ${PII_LABEL[k] ?? "a value"})` : "••••")),
    };
  };
  return { found, render };
}

/** Gates whose answer is a password, a code or a PIN: a short chat message then is never kept (D-rev10). */
const SECRET_GATES: ReadonlySet<string> = new Set(["LOGIN", "OTP", "CAPTCHA", "AADHAAR", "EVC", "DSC", "PAYMENT"]);

/** True when the run is open and waits on a login / OTP / captcha-like gate, or its page has a secret field. */
export function secretWaitOpen(r: BrainRun | null | undefined): boolean {
  if (!runIsOpen(r)) return false;
  return !!r!.secretField || (r!.waitingFor?.kind === "gate" && SECRET_GATES.has(r!.waitingFor.gate));
}

/** A short reply, normalised: lower case, marks and extra spaces gone, curly quotes straight (letters and digits stay). */
export function normaliseShort(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]/gu, " ")
    .replace(/(^|\s)'+|'+(?=\s|$)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Short chat words that are a command or a plain reply, never a password (normalised: normaliseShort). */
const KNOWN_SHORT: ReadonlySet<string> = new Set([
  "stop", "stop it", "stop now", "pause", "pause it", "resume", "resume it", "continue", "go on", "go ahead", "carry on",
  "keep going", "wait", "hold on", "please wait", "wait please", "cancel", "help", "help me", "yes", "no", "yes please",
  "no thanks", "ok", "okay", "ok thanks", "thanks", "thank you", "hi", "hello", "hey", "why", "what", "how", "where",
  "when", "who", "what now", "now what", "what next", "why not", "retry", "try again", "again", "next", "next step",
  "skip", "skip it", "start", "restart", "start again", "status", "hmm", "sorry", "sure", "fine", "great", "cool",
  "nice", "good", "not yet", "later", "go", "proceed", "login", "log in", "logged in", "signed in", "captcha", "otp",
  "password", "stuck", "its stuck", "it's stuck", "hurry", "faster", "slow", "why slow",
  // D-rev19b: one-word "I did it" replies: they go to the brain (confirm_done), never taken as the secret.
  "done", "paid", "sorted", "sent", "submitted", "finished", "completed", "did", "entered", "typed", "verified",
  // D-rev22: two-word "I did it" / status replies, so the 1-2 word secret rule lets them reach the brain.
  "its done", "it's done", "ok done", "all done", "done now", "ok sorted", "all sorted", "sorted now", "i paid", "paid now",
  "i did", "i did it", "did it", "done it", "not received", "no code", "code sent", "not working", "logged out", "signed out",
  "stop please", "please stop", "no wait", "wait now", "resend otp", "resend code", "resend it", "send again", "new otp",
]);

/** D-rev19b: a known short word or command ("paid", "stop"), never a password (the R2 guard lets it reach the brain). */
export const isKnownShort = (raw: string) => KNOWN_SHORT.has(normaliseShort(raw));

/**
 * D-rev10 (review bug 1): while a login / OTP / captcha waits, a message of 1 or 2 words that is not a done word or a
 * known command ("sunshine2", "x7Kp2") is taken as the secret itself: never stored, never sent to the model.
 */
export function looksLikeSecretReply(raw: string): boolean {
  const words = raw.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 2) return false;
  const n = normaliseShort(raw);
  return !n || !KNOWN_SHORT.has(n);
}

/** A stored card in one line (assistant side of the chat), value-blind. */
export function cardLine(card: { t?: unknown; data?: unknown }, isValue?: IsValue): string {
  const d = (card.data ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof d[k] === "string" ? (d[k] as string) : "");
  switch (card.t) {
    case "text": {
      // D-rev13: a connector approve card (D-cc2) tells the USER what goes and to whom; the brain reads only its
      // first line ("Send the note with Demo?"), never the value labels' neighbours or the recipient.
      const buttons = Array.isArray(d.buttons) ? (d.buttons as { action?: { type?: unknown } }[]) : [];
      // #14: a workflow's "send to a new address?" card lists the address on its second line (for the owner only).
      if (buttons.some((b) => b?.action?.type === "approve_tool" || b?.action?.type === "wf_ask_answer")) return `[approve card: ${blind(str("markdown").split("\n")[0] ?? "", isValue, 120)} Yes / No]`;
      return blind(withoutEndHeading(str("markdown")), isValue);
    }
    case "run_progress": return "[the task card: live steps]";
    case "your_turn": return `[your-turn card: ${blind(String(d.kind ?? "a step"), isValue, 40)}]`;
    case "missing_data": {
      const items = Array.isArray(d.items) ? (d.items as { label?: unknown }[]) : [];
      return `[asked the user for: ${items.map((i) => blind(String(i.label ?? ""), isValue, 60)).filter(Boolean).join("; ") || "a value"}]`;
    }
    case "field_review": return "[check-the-values card before the final submit]";
    case "rule_confirm": return "[site permission card]";
    case "error": return `[error card: ${blind(str("message"), isValue, 160)}]`;
    case "result": return `[result card: ${blind(str("summary"), isValue, 160)}]`;
    default: return `[${typeof card.t === "string" ? card.t : "a"} card]`;
  }
}

const GATE_WORDS: Record<string, string> = {
  LOGIN: "the user to log in", CAPTCHA: "the user to type the captcha", OTP: "the user to enter the OTP",
  AADHAAR: "the user to enter the Aadhaar OTP", DSC: "the user to sign with DSC", EVC: "the user to verify with EVC",
  PAYMENT: "the user to pay", SUBMIT: "the user's Yes on the approve card; then the app clicks the final submit / send", MISSING_DATA: "a value from the user",
};

function waitLine(w: BrainWait, isValue?: IsValue): string {
  switch (w.kind) {
    case "gate": return w.gate === "SETUP" && w.step === "~setup:open" // live run 8: a page that did not load is no step on the site
      ? "It waits for the user to reload the site's page in the run tab (it did not load) or open it, then press done."
      : `It waits for ${GATE_WORDS[w.gate] ?? "the user to do one step in the site tab"}.`;
    case "value": return `It waits for the user to give: ${w.items.map((i) => `${i.name} (${blind(i.label, isValue, 60)})`).join(", ")}.`;
    case "stuck": return "The hands could not do a step and asked the user to do it in the tab (its name is in <page_data>).";
    case "review": return "It waits for the user to check the filled values before the final submit.";
    case "away": return `The tab left the site (${blind(w.host, isValue, 60) || "another site"}); it waits for the user there.`;
    case "rule": return `It waits for the user to allow the site ${blind(w.host, isValue, 60)}.`;
  }
}

const STATUS_WORDS: Record<string, string> = {
  queued: "starting", running: "working", waiting_human: "waiting for the user", paused: "paused",
  ready_to_submit: "waiting for the user's check before submit", done: "done", failed: "failed", stopped: "stopped by the user",
  // CORE2-2 / A1: a replay that could not do a step on a changed page; it waits for a hint, one more try or the user's step.
  needs_repair: "stopped at a step that needs repair (the page changed)",
};
const OPEN = new Set(["queued", "running", "waiting_human", "paused", "ready_to_submit", "needs_repair"]);

/** True when the run can still take steer / pause / resume / stop. */
export const runIsOpen = (r: BrainRun | null | undefined) => !!r && OPEN.has(r.status);

/** CORE3 A3c: the step the user does, in plain words: a [session.x] tag is its name, a bare step id (s03) is "Step 3". */
export function stepWords(intent: string): string {
  const t = plain(intent);
  const m = /^s0*(\d+)$/i.exec(t);
  return m ? `Step ${m[1]}` : t;
}

/**
 * CORE3 A3c: why the run is not going on, as ONE fixed sentence chosen by code from CODE fields only: the gate kind,
 * the waiting kind, the run status, the failed tries and the act's op word. The explorer's own text (its reason, the
 * last problem) is page-shaped and never read here, so the brain cannot repeat an invented reason ("the page did not
 * respond"). Shown only while the run is stopped or waiting; null otherwise.
 */
export function stopFact(r: BrainRun): string | null {
  const w = r.waitingFor;
  const stopped = !!w || ["waiting_human", "ready_to_submit", "needs_repair", "failed", "stopped", "paused"].includes(r.status);
  if (!stopped) return null;
  const op = r.op && /^[A-Z_]{2,12}$/.test(r.op) ? ` The last act was ${r.op}.` : "";
  const tries = r.tries && r.tries > 0 ? ` It tried ${Math.min(r.tries, 9)} time(s).` : "";
  // Live run 5: the error card said the site refuses this browser; without this line the brain was told "not known" and
  // ended with "I stopped after the search step, and I do not know why." The site's refusal is the reason, said plainly.
  if (!w && r.refused === "bot_wall") return "Why it stopped: the site refuses automated browsing (it shows a check that asks to confirm the user is not a bot). FINORCH never tries a bot check, so the task stopped there. The user can open the page in their own browser.";
  if (!w && r.refused === "no_playback") return "Why it stopped: the site does not play videos in this browser (each video it opened says it is unavailable). FINORCH cannot make it play, so the task stopped there. The user can open the video in their own browser.";
  if (!w && r.refused === "edit_blocked") return "Why it stopped: the site does not let this browser edit the page (the page says editing is blocked from this network or there is no permission), so the edit box is locked. FINORCH cannot type there; the block is the site's.";
  // Live run 13 (shop-shoes L1, shop-search-l3): the error card said the site answered with its own error page (HTTP 503 /
  // "Oops! Something went wrong"), but no code kind was kept and the last words were "The task stopped, and I do not know why".
  if (!w && r.refused === "site_error") return "Why it stopped: the site answered with an error page (it shows only an error message and nothing to work on: a fault on the site's side, or it refused this browser). FINORCH cannot fix that, so the task stopped there. The user can try again later, or open the page in their own browser.";
  // Live run 8 (shop-contact-l1): a start page that did not load waited at a SETUP gate and the chat said "A safety rule stopped me".
  // The setup cause is a code marker on the gate: each one in its own true words.
  if (w?.kind === "gate" && w.gate === "SETUP" && w.step === "~setup:open") return "Why it stopped: the site's page did not load in the run tab (the site may be down, or it refuses this browser). No safety rule stopped it. The user can reload the tab or open the page, then press done.";
  if (w?.kind === "gate" && w.gate === "SETUP" && w.step === "~setup:credit") return AI_CREDIT_TERMS.stopFact; // D-r15
  if (w?.kind === "gate" && w.gate === "SETUP" && w.step === "~setup:credits") return RUN_CREDITS_TERMS.stopFact; // credits plan: the 90% ask
  if (w?.kind === "gate" && w.gate === "SETUP" && (w.step === "~setup:key")) return "Why it stopped: the AI key does not work. The user fixes it in Settings, then presses done.";
  if (w?.kind === "gate" && w.gate === "SETUP" && (w.step === "~setup:limit" || w.step === "~setup:cap")) return "Why it stopped: the AI use limit is reached. The user can raise it in Settings, then press done.";
  if (w?.kind === "gate") return "Why it stopped: a safety rule or gate waits for the user.";
  if (w?.kind === "value") return "Why it stopped: it needs a value from the user.";
  if (w?.kind === "stuck") return `Why it stopped: it could not do this step and the user does it.${tries}${op}`;
  if (w?.kind === "away") return "Why it stopped: the tab is not on the site.";
  if (w?.kind === "review") return "Why it stopped: it waits for the user's check.";
  if (w?.kind === "rule") return "Why it stopped: it waits for the user to confirm a rule.";
  if (r.status === "needs_repair") return `Why it stopped: a saved step did not work on the page.${tries}${op}`;
  // Live run 13: "the exact reason is not known. Say so" became "I do not know why" in the chat. Code's card above names what
  // it saw; the brain points to it and says what the user can do, never that it does not know why.
  if (r.status === "failed") return `Why it stopped: the task failed; the card above in the chat says what code saw. Do not guess another reason and do not say you do not know why: point to that card and say the user can try again or do the step in the site tab.${tries}${op}`;
  if (r.status === "stopped") return "Why it stopped: the user stopped it.";
  return "Why it stopped: the run stopped by itself; the card above in the chat says what code saw. Do not guess another reason and do not say you do not know why: point to that card and say the user can resume, try again later, or open the site themselves.";
}

/** The <state> block: the task, the run, what it waits for. Words only. */
export function stateText(f: BrainFacts, isValue?: IsValue): string {
  const lines: string[] = [];
  if (f.goal) lines.push(`Task of this chat: ${blind(f.goal, isValue, LINE_MAX, true)}`);
  if (f.site) lines.push(`Site: ${blind(f.site, isValue, 80)}`);
  const r = f.run;
  if (!r) lines.push(f.goal ? "No task is open now." : "No task yet in this chat.");
  else {
    lines.push(`The task is ${STATUS_WORDS[r.status] ?? r.status}${r.mode === "replay" ? " (a saved helper runs it)" : r.mode === "training" ? " (learning it now)" : ""}.`);
    if (!OPEN.has(r.status)) lines.push("It has ended: no task is open now.");
    // D-rev10: step names, the step in hand and the last problem come from web pages: only in <page_data>.
    if (r.done.length) lines.push(`Steps done: ${r.done.length} (names in <page_data>).`);
    if (r.current) lines.push("The hands are on a step now (in <page_data>).");
    const why = stopFact(r);
    if (why) lines.push(why);
    // 9 Dec: the hands' state as a fact, so the brain never says "I am on this step now" while the run waits for the user.
    if (OPEN.has(r.status)) lines.push(["running", "queued"].includes(r.status) ? "The hands are working now." : "The hands are NOT working now: the task waits for the user (or is paused). Never say you are working on it or that you continue until it is running again.");
    if (r.waitingFor) lines.push(waitLine(r.waitingFor, isValue));
    if (r.hints?.length) lines.push(`Guidance the hands keep: ${r.hints.map((h) => blind(h, isValue, 120, true)).join(" | ")}`);
  }
  // M12 J7: a run paused for a side task; when the side task ends the app asks "Back to …?" with [resume].
  if (f.parked) lines.push(`A task is parked (paused for a side task): ${blind(f.parked, isValue, 120, true)}. Only one task can be parked.`);
  // Q7 (quality mode): the skill in play and the repeat count, as facts (names and a number only).
  if (f.skill) lines.push(`Skill in play: ${blind(f.skill, isValue, 80)}.`);
  if (f.repeat) lines.push(`Repeat count: ${f.repeat} time(s).`);
  if (f.gave?.length) lines.push(`The user just gave: ${f.gave.join(", ")} (saved; you never see the value).`);
  return lines.join("\n");
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();

/**
 * A value check that lets words of the chat's own order through (the hands see the order anyway, like hintHasValue's
 * `order`): "chinnu" in "msg hi to chinnu" is the task, not a leaked value.
 */
function exceptOrder(isValue: IsValue | undefined, order: string | null | undefined): IsValue | undefined {
  if (!isValue || !order) return isValue;
  const inOrder = ` ${norm(order)} `;
  return (w) => {
    const n = norm(w);
    return isValue(w) && !(n && inOrder.includes(` ${n} `));
  };
}

/** Max characters of the whole <page_data> block. */
export const PAGE_DATA_MAX = 900;

/** One page-derived text for <page_data>: value-blind, capped, and no characters that could close or open a tag. */
const pageItem = (s: string, isValue: IsValue | undefined, max: number) => `"${blind(s, isValue, max).replace(/[<>{}`"]/g, " ").replace(/\s+/g, " ").trim()}"`;

/**
 * D-rev10 (review bug 5): the run's texts that web pages can shape (the explorer's step names and reason for the step
 * in hand, the last error, the stuck step), in one capped block the prompt marks as untrusted data, never
 * instructions. "(none)" when there is nothing.
 */
function pageData(f: BrainFacts, isValue?: IsValue, strict?: IsValue): string {
  const r = f.run;
  if (!r) return "(none)";
  const lines: string[] = [];
  // Live run 7: the page a done run ended on, first (the cap never cuts it): the done sentence names it. The heading is
  // checked against EVERY stored value (`strict`, not the order-words exception): a heading that is a value (the order's
  // search term, a contact's chat) is never sent; the brain names it with the order's own words.
  if (r.status === "done" && r.endPage) {
    const h = r.endPage.heading?.replace(/\s+/g, " ").trim();
    const named = !h ? "" : blind(h, strict, 200) === h ? `${pageItem(h, isValue, 100)} on ` : "a page whose heading is a value of the order (say it with the order's own words) on ";
    lines.push(`page open at the end: ${named}${pageItem(r.endPage.host, isValue, 80)}`);
    // Live run 9 (form site): code saw the page answer the Submit below the form (a count of new text; the words are never read).
    if (r.endPage.answered) lines.push("after Submit: the page answered below the form, showing what was submitted (code saw it appear; its words are not given)");
  }
  if (r.done.length) lines.push(`steps done: ${r.done.map((d, i) => `${i + 1}. ${pageItem(d, isValue, 80)}`).join(" ")}`);
  if (r.current) lines.push(`step in hand: ${pageItem(r.current, isValue, 120)}`);
  if (r.lastStep && (r.waitingFor?.kind === "stuck" || r.status === "needs_repair")) lines.push(`last step done (action and value label by code; element name from the page): ${pageItem(r.lastStep, isValue, 120)}`);
  if (r.waitingFor?.kind === "stuck") lines.push(`step the user does in the tab: ${pageItem(stepWords(r.waitingFor.intent), isValue, 120)}`);
  const text = lines.join("\n");
  return !text ? "(none)" : text.length > PAGE_DATA_MAX ? `${text.slice(0, PAGE_DATA_MAX - 1)}…` : text;
}

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * Live run 7 (article-open-l2: "The task ended. Check your encyclopedia tab for the article."): the line code adds to a done
 * sentence that does not name the page the run ended on: "The page open now is “Charminar” (en.encyclopedia.test)." The
 * heading and host pass `blind` (a value-like or secret-like heading gives no line). null: nothing to add.
 */
/** Code's end-page line as the brain reads it later in <chat>: the page heading (page text, maybe a value) never goes back. */
const withoutEndHeading = (text: string) => text
  .replace(/What I read: [^\n]*/g, READ_HIDDEN)
  .replace(/The page open now is “[^”]*” \(([^)]*)\)(?:, for “[^”]*”)?\./g, "The page open now is the one the task asked for ($1).")
  .replace(/The page open now is the one for “[^”]*” \(([^)]*)\)\./g, "The page open now is the one the task asked for ($1).");

/** Page text that asks for or names a secret ("Enter your OTP") is never repeated to the user by code. */
const secretWords = (t: string) => asksForSecret(t) || hintHasSecret(t) || /\b(?:otp|password|passcode|pin|cvv|captcha|card number)\b/i.test(t);
const clean = (t: string) => t.replace(/[<>{}`"“”[\]]/g, " ").replace(/\s+/g, " ").trim();

/**
 * D-pop7e (live run 7, shop-search-l4): the end address's query value that is the order's own words ("tshirt" in "tshirt
 * dhundo"), for the user's line: what the page open now is for. Every word of it must be a word of the order (the user typed
 * it; the model never sees it); `blind` with the order's words allowed must leave it as is; no secret word. undefined: none.
 */
function orderQuery(p: { query?: string[] }, goal: string | null | undefined, isValue: IsValue | undefined): string | undefined {
  if (!goal) return undefined;
  const inOrder = ` ${words(goal)} `;
  for (const raw of p.query ?? []) {
    const v = clean(raw).slice(0, 60);
    const w = words(v);
    if (!w || !w.split(" ").every((x) => inOrder.includes(` ${x} `))) continue;
    if (blind(v, isValue, 200) !== v || secretWords(v)) continue;
    return v;
  }
  return undefined;
}

/** The brain's view of code's read line (the values stay on the owner's cards). */
const READ_HIDDEN = "What I read: (shown to the user on the cards above).";
const READ_MAX = 8;
const READ_ITEM_MAX = 160;

/**
 * Live run 10 (docs-three-pages: "tell me the title of each"): the run read the three titles (three extract cards), but the
 * done sentence, written by the value-blind model, said only "I read the three page titles". Code's line lists what the run
 * read, in order, on its own line: "What I read: File system | Node.js …; Path | …; URL | …." Public page text the owner's
 * cards already show; never a secret-asking text; a value the sentence names already is not repeated. The brain never
 * reads it back (cardLine hides it). null: nothing read, or all of it named already.
 */
export function readLine(r: BrainRun | null | undefined, reply: string): string | null {
  if (r?.status !== "done" || !r.reads?.length) return null;
  const said = ` ${words(reply)} `;
  const items: string[] = [];
  for (const row of r.reads) {
    const pairs = row.map((a) => ({ label: clean(a.label).slice(0, 60), value: clean(a.value) })).filter((a) => a.value);
    if (!pairs.length) continue;
    const raw = pairs.length === 1 ? pairs[0]!.value : pairs.map((a) => (a.label ? `${a.label}: ${a.value}` : a.value)).join(", ");
    const item = raw.length > READ_ITEM_MAX ? `${raw.slice(0, READ_ITEM_MAX - 1)}…` : raw;
    if (secretWords(item) || items.includes(item) || (words(item) && said.includes(` ${words(item)} `))) continue;
    items.push(item);
    if (items.length >= READ_MAX) break;
  }
  return items.length ? `What I read: ${items.join("; ")}.` : null;
}

export function endPageLine(r: BrainRun | null | undefined, reply: string, valueCheck?: IsValue, goal?: string | null): string | null {
  const isValue = exceptOrder(valueCheck, goal); // the order's own words ("charminar") are the task, as in brainVars
  const p = r?.status === "done" ? r.endPage : undefined;
  if (!p || blind(p.host, isValue, 200) !== p.host) return null;
  const q = orderQuery(p, goal, isValue);
  const forQ = q && !words(reply).includes(words(q)) ? q : undefined; // the sentence names it already: not again
  const heading = p.heading?.replace(/\s+/g, " ").trim().slice(0, 80);
  // Any change `blind` makes (a PII shape, a digit run, a secret word, a stored value) means: no heading in the line.
  const h = heading && blind(heading, isValue, 200) === heading ? clean(heading) : "";
  const named = !h || words(reply).includes(words(h)) || secretWords(h) ? "" : h; // nothing left, or the sentence names it already
  const line = named ? `The page open now is “${named}” (${p.host})${forQ ? `, for “${forQ}”` : ""}.` : forQ ? `The page open now is the one for “${forQ}” (${p.host}).` : null;
  return !line || asksForSecret(line) ? null : line;
}

/** User lines that were never kept or were masked: never sent again (their place in the chat is dropped). */
const NOT_RESENT = [/^\(message not kept/i, /^\(order not kept/i, /^\(not kept\)$/i, /••••/];

/**
 * D-rev10: one old chat turn for <chat>. A user line that was masked or not kept is dropped; a short user line with a
 * letters-and-digits token ("sunshine2", stored before this fix) is hidden; every line passes `blind` (scanPii +
 * hintHasSecret + stored values) again.
 */
export function turnLine(t: BrainTurn, isValue: IsValue | undefined): string {
  if (t.role === "user") {
    if (NOT_RESENT.some((re) => re.test(t.text.trim()))) return "";
    const words = t.text.trim().split(/\s+/);
    if (words.length <= 2 && words.some((w) => /\p{L}/u.test(w) && /\p{N}/u.test(w))) return `user: ${HIDDEN_SECRET}`;
  }
  const b = blind(t.text, isValue, LINE_MAX, t.role === "user"); // D-pop7a: the user's own words keep a marked amount
  return b ? `${t.role === "user" ? "user" : "you"}: ${b}` : "";
}

/** Max tools and characters of the <connectors> block. */
export const CONNECTORS_MAX = 30;
export const CONNECTORS_TEXT_MAX = 3000;
const TOOL_DESC_MAX = 200;
/** A tool name the brain may see: the use_connector schema allows 320 chars; MCP names are at most 75. */
const TOOL_NAME_SHOWN = /^[a-zA-Z0-9_.:-]{1,320}$/;

/**
 * C1 (D-conn1): the <connectors> block: one line per tool of a connected app, "name (kind, app): description". Names
 * and descriptions only, never a value or token. A custom MCP server's description is untrusted text (C4): capped,
 * stripped of tag characters, marked "(from the server)"; the prompt treats the whole block as data.
 */
export function connectorsText(tools: readonly BrainConnectorTool[] | undefined, isValue?: IsValue): string {
  // D-rev14: a name is shown whole or not at all (a cut or cleaned name would point at another tool).
  const lines = (tools ?? []).filter((t) => TOOL_NAME_SHOWN.test(t.name)).slice(0, CONNECTORS_MAX).map((t) => {
    const name = t.name;
    const app = blind(t.app, isValue, 60).replace(/[<>{}`"]/g, " ");
    const desc = blind(t.description, isValue, TOOL_DESC_MAX).replace(/[<>{}`"]/g, " ").replace(/\s+/g, " ").trim();
    return `- ${name} (${t.kind === "send" ? "send: the user says Yes first" : t.kind}, ${app})${desc ? `: ${t.untrusted ? `(from the server) "${desc}"` : desc}` : ""}`;
  });
  const text = lines.join("\n");
  return !text ? "(none)" : text.length > CONNECTORS_TEXT_MAX ? `${text.slice(0, CONNECTORS_TEXT_MAX - 1)}…` : text;
}

/** Q7: the newest lines that fit `budget` characters (oldest dropped first); the newest line always stays. */
export function fitChat(lines: readonly string[], budget: number): string {
  let used = 0;
  let from = lines.length;
  while (from > 0 && (from === lines.length || used + lines[from - 1]!.length + 1 <= budget)) used += lines[--from]!.length + 1;
  return lines.slice(from).join("\n");
}

/** The prompt's `{{slots}}` (prompts/system/brain.md). `message` = the user's words after typedValues (or "" for an event). */
export function brainVars(f: BrainFacts, message: string, valueCheck?: IsValue): Record<string, string> {
  const isValue = exceptOrder(valueCheck, f.goal);
  const lines = (f.full ? f.turns : f.turns.slice(-BRAIN_TURNS)).map((t) => turnLine(t, isValue)).filter(Boolean);
  const chat = f.full ? fitChat(lines, QUALITY_CHAT_CHARS) : lines.join("\n");
  return {
    chat: chat || "(empty: this is the first message)",
    // M12 J9: the older turns, folded by summary.ts; scrubbed like the history (each sentence passes `blind`).
    summary: f.summary ? f.summary.split(/(?<=[.!?])\s+|\n+/).map((x) => blind(x, isValue, 600)).filter((x) => x && x !== HIDDEN_SECRET && x !== HIDDEN_VALUE).join(" ").slice(0, 700) || "(none)" : "(none)",
    state: stateText(f, isValue),
    page: pageData(f, isValue, valueCheck),
    rules: f.rules.map((r) => `- ${blind(r, isValue, 200)}`).join("\n") || "(none)",
    event: f.event ?? "(none)",
    connectors: connectorsText(f.connectors, isValue),
    // The user's own words are this turn's order (the hands get them as a goal or guidance, checked again there):
    // only PII shapes and secrets are cut here, a word that matches a stored value is not.
    message: message ? blind(message, exceptOrder(valueCheck, `${f.goal ?? ""} ${message}`), MESSAGE_MAX, true) : "(none)",
  };
}

const ASK_VERB = /\b(type|enter|send|give|share|tell|paste|write|provide|reply|post|put|drop|forward|text|dm|key in|input)\b/i;
const SECRET_NOUN = /\b(pass ?words?|passcodes?|passwd|pwd|otps?|one[- ]time (?:password|code|pin)|m?pins?|tpin|upi pin|cvv|cvc|captcha|card (?:number|no|details)|(?:debit|credit|atm) card|pan|aadhaa?r|codes?)\b/i;
const CHAT_PLACE = /\b(here|in (?:the |this |our )?chat|to me|with me|me (?:the|your|its|it)|in your (?:next )?(?:reply|message|answer)|reply with)\b/i;
const SAFE_PLACE = /\b(site|tab|page|portal|website|browser|box|field|form|yourself|there|button|screen|window)\b/i;

/** Live run 13: code's line in place of a sentence that says the reason a task stopped is not known. */
export const NO_WHY_LINE = "It stopped there; the card above says what happened. You can try again later, or open the site yourself.";
const NO_WHY_RE = /[^.!?\n]*\b(?:(?:i|we)\s+(?:do\s+not|don['’]?t|did\s+not|didn['’]?t)\s+know\s+why|(?:i|we)\s+(?:am|are)\s+not\s+sure\s+why|(?:it\s+is|it['’]s)\s+(?:not\s+(?:known|clear)|unclear)\s+why|(?:the\s+)?(?:exact\s+)?reason\s+is\s+(?:not\s+known|unknown)|for\s+(?:an\s+)?unknown\s+reason)\b[^.!?\n]*[.!?]?/gi;
/**
 * Live run 13 (shop-shoes L1, shop-search-l3; r9 and r11 tried the prompt): "The task stopped, and I do not know why" must
 * never reach the user. Code replaces each such sentence (whatever the model was told) with one plain line that points to
 * the card and says what the user can do; the line is added once.
 */
export function noUnknownWhy(text: string): string {
  if (!NO_WHY_RE.test(text)) return text;
  NO_WHY_RE.lastIndex = 0;
  let used = false;
  const out = text.replace(NO_WHY_RE, (m) => {
    const lead = /^\s*/.exec(m)![0];
    if (used) return "";
    used = true;
    return `${lead}${NO_WHY_LINE}`;
  });
  return out.replace(/(open the site yourself\.)\s*Try again later\.?/i, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * D-rev10 (review bug 5): true when a brain text asks the user to type a password, OTP, PIN, code, card number or PAN
 * in the chat (a sentence with an ask verb + a secret word, and the chat as the place or no site / tab / box named).
 * Such a reply is dropped: a page text may have steered the model.
 */
export function asksForSecret(text: string): boolean {
  return text.split(/[.!?\n]+/).some((s) => ASK_VERB.test(s) && SECRET_NOUN.test(s) && (CHAT_PLACE.test(s) || !SAFE_PLACE.test(s)));
}
