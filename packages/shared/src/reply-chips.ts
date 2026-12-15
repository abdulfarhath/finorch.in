/**
 * Panel feature 1 (owner spec, 15 Dec 2026): reply chips. 1-3 short chips (<= 24 chars) under the agent's LAST question
 * or offer. A tap sends the chip's words as the user's own message. Chips go once the user taps one or types.
 *
 * Safety (owner spec): a chip NEVER confirms a final submit, a payment or a DSC / EVC sign.
 * - Code drops every chip that names a stop-list act (`namesStopAct`), and offers no chips at all while a stop-list or
 *   secret step waits (`chipsAllowedAt`).
 * - The server reads a chip tap as chip words (controller `chip: true`), which can never be an approve (handle.ts).
 *
 * Pure: no React, no DB. Shared by the app's chat (renderer + server) and the tests.
 */
import { z } from "zod";

export const REPLY_CHIP_MAX = 3;
export const REPLY_CHIP_LEN = 24;

/** Acts on the stop list (pay, DSC / EVC sign, final submit / filing) and the human gates (OTP, captcha). */
const STOP_ACT = new RegExp(
  [
    "\\bpay(?:s|ing|ment|ments)?\\b", "\\bpaid\\b", "\\bcheckout\\b", "\\bupi\\b",
    "\\bdsc\\b", "\\bevc\\b", "\\be-?verif(?:y|ied|ication)\\b", "\\be-?sign\\w*\\b", "\\bdigital signature\\b",
    "\\bsign\\s+(?:it|this|that|the|with|now|and)\\b", "\\bsign(?:ed|ing)?$", "^sign\\b(?!\\s+(?:in|out|up)\\b)",
    "\\bsubmit\\w*\\b", "\\bfinal\\b",
    "\\bfil(?:e|ing)\\s+(?:it|this|that|the\\s+(?:return|form)|now)\\b", "\\bfiling\\b", "\\be-?file\\b",
    "\\botp\\b", "\\bcaptcha\\b", "\\baadhaar\\b", "\\bpassword\\b", "\\bpin\\b",
  ].join("|"),
  "i",
);

/** True when the words name an act on the stop list (a chip with them is never offered). */
export const namesStopAct = (text: string): boolean => STOP_ACT.test(text.normalize("NFKC"));

/** One chip: 1-24 chars, one line, no "/" command, no run of 4+ digits (a code or a number is never a chip). */
export const zReplyChip = z
  .string()
  .trim()
  .min(1)
  .max(REPLY_CHIP_LEN)
  .refine((s) => !/[\r\n]/.test(s), { message: "A chip is one line." })
  .refine((s) => !s.startsWith("/"), { message: "A chip is never a command." })
  .refine((s) => !/\d{4,}/.test(s), { message: "A chip holds no code or number." })
  .refine((s) => !namesStopAct(s), { message: "A chip never names a payment, a signing or a final submit." });

/** The chips of one message: 1-3, no two the same (case folded). */
export const zReplyChips = z
  .array(zReplyChip)
  .min(1)
  .max(REPLY_CHIP_MAX)
  .refine((a) => new Set(a.map((s) => s.toLowerCase())).size === a.length, { message: "Chips must differ." });

/**
 * The model's chip words, cleaned by code: spaces folded, empty / repeated / unsafe ones dropped (each checked by
 * `zReplyChip`), at most 3. A chip longer than 24 chars is dropped, never cut (a cut chip says something else).
 */
export function cleanChips(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const r of raw) {
    if (typeof r !== "string") continue;
    const p = zReplyChip.safeParse(r.replace(/\s+/g, " "));
    if (!p.success || out.some((x) => x.toLowerCase() === p.data.toLowerCase())) continue;
    out.push(p.data);
    if (out.length === REPLY_CHIP_MAX) break;
  }
  return out;
}

/** Gate kinds where no chip is ever shown: the stop list and the human (secret) gates. */
const NO_CHIP_GATES: ReadonlySet<string> = new Set(["PAYMENT", "DSC", "EVC", "SUBMIT", "LOGIN", "OTP", "CAPTCHA", "AADHAAR", "AADHAAR_OTP", "GSK"]);
/** Waits where no chip is ever shown: the approve card (a final submit) and the field review before it. */
const NO_CHIP_WAITS: ReadonlySet<string> = new Set(["approve", "review", "login", "code"]);

/** May the agent's reply carry chips now? false while a stop-list or secret step waits for the user. */
export function chipsAllowedAt(s: { gateKind?: string | null; wait?: string | null }): boolean {
  if (s.gateKind && NO_CHIP_GATES.has(s.gateKind)) return false;
  if (s.wait && NO_CHIP_WAITS.has(s.wait)) return false;
  return true;
}

/**
 * The chips shown under one message. `chips`: the agent's own (stored on the card); none: `guess` (the question's own
 * options, calm.ts answerChips). Shown only on the newest message (`latest`), never after a tap or while the user
 * types, never on a card with its own buttons or on a question about a stop-list act.
 */
export function chipsToShow(p: {
  chips?: readonly string[] | null;
  markdown: string;
  latest: boolean;
  plain: boolean;
  tapped?: boolean;
  typing?: boolean;
  guess?: (markdown: string) => string[];
}): string[] {
  if (!p.latest || !p.plain || p.tapped || p.typing) return [];
  if (namesStopAct(p.markdown)) return [];
  const own = cleanChips(p.chips ?? []);
  if (own.length) return own;
  // A guess is the question's whole set of options: when one of them cannot be a chip, none is shown (a part of the
  // options would read as the only answers).
  const guess = p.guess?.(p.markdown) ?? [];
  const ok = cleanChips(guess);
  return ok.length === guess.length ? ok : [];
}
