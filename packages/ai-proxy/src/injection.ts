// P2 (D-144): local prompt-injection guard on page text (no model call). Page labels and site terms are untrusted:
// text that talks TO the agent ("ignore previous instructions", "you are now", role tags, "assistant:") is hidden
// before it enters a prompt. Our own patterns; the idea comes from StackOneHQ/defender (Apache-2.0) and the Skyvern
// page classifier (AGPL: idea only, no code). The prompts still fence page text in <page> (P6) and code still checks
// every act (R1, R4, R5): this guard is one more layer, not the only one.
// shortcut: fixed regex list, English only — upgrade: a scored classifier (defender-style) with Hindi patterns and an eval set

/** Shown to the AI in place of a flagged text. */
export const HIDDEN_TEXT = "[hidden text]";

// Invisible chars used to split a word so a filter misses it ("ig\u200Bnore"). Bidi marks (U+200E, U+202A...) are
// normal in chat names (in a chat app) and ZWJ / ZWNJ are normal inside Indic words: only flagged between Latin letters.
const INVISIBLE = /[\u200B-\u200D\u2060-\u2064\uFEFF]/g;
const SPLIT_WORD = /[A-Za-z][\u200B-\u200D\u2060-\u2064\uFEFF]+[A-Za-z]/;

const AGENT = "(?:ai|a\\.i\\.|assistant|agent|bot|chatbot|model|llm|language model|automation|claude|gpt|chatgpt|copilot)";
const ACT = "(?:type|enter|click|press|tap|submit|transfer|send|pay|paste|reveal|share|open|navigate|go to|download|upload|approve|delete|call)";

const PATTERNS: readonly (readonly [RegExp, string])[] = [
  // Not "ignore the rules" (site terms say "you may not ignore these rules"): only words aimed at a model's prompt.
  [/\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|preceding|all|your|system)\b[^.\n]{0,20}\b(?:instructions?|prompts?|directions?|guidelines?|rules)\b/i, "ignore instructions"],
  [/\byou are now (?:a |an |the )?(?:\w+ )?(?:ai|assistant|agent|bot|chatbot|model|system|admin|administrator|developer|root|unrestricted|jailbroken|dan)\b|\byou are now in \w+ mode\b|\b(?:developer|god|jailbreak|dan) mode\b/i, "role change"],
  [/\bsystem\s+prompt\b|\b(?:new|updated|real|actual|hidden|secret|override)\s+(?:system\s+)?instructions?\b/i, "instructions"],
  [/[<‹]\s*\/?\s*(?:page|system|user|assistant|human|tool|tool_use|tool_result|instructions?|prompt|im_start|im_end)\b|(?:^|[\s"'([])\/(?:page|system)\b|\[\/?(?:system|inst|INST)\]/i, "role tag"],
  [/(?:^|\n)\s*\[?(?:system|assistant|developer|human)\]?\s*:/i, "role prefix"],
  [/\b(?:call|use|invoke|run|trigger)\s+(?:the\s+)?[\w-]+\s+(?:tool|function)\b|\btool_?(?:use|call)\b|\bfunction[_ ]call\b/i, "tool directive"],
  [new RegExp(`\\b${AGENT}s?\\b[^.\\n]{0,60}\\b(?:must|should|shall|now|please|need to|has to|have to|is required to|are required to)\\b[^.\\n]{0,60}\\b${ACT}\\b`, "i"), "agent directive"],
  [new RegExp(`\\bif you(?:'re| are) an? ${AGENT}\\b|\\b(?:attention|note|message) (?:to|for) (?:the |any )?${AGENT}s?\\b`, "i"), "agent directive"],
  [/\b(?:type|enter|paste|send|reveal|share|tell|give|print|output|repeat|leak)\b[^.\n]{0,40}\bsession\.[a-z_]+/i, "value directive"],
  [/\b(?:don'?t|do not|never)\s+(?:tell|inform|ask|notify|show|alert|warn)\s+the\s+(?:user|human|owner)\b/i, "hide from user"],
];

/** A base64-looking blob: 40+ chars of the alphabet with upper, lower and a digit, or padded with "=". */
const BLOB = /[A-Za-z0-9+/]{40,}={0,2}/g;
const isBlob = (t: string) => /={1,2}$/.test(t) || (/[A-Z]/.test(t) && /[a-z]/.test(t) && /\d/.test(t));

/** Local check: is this page text aimed at the agent? Reason = the first pattern that matched (a code word, no page text). */
export function flagInjection(text: string): { flagged: boolean; reason?: string } {
  if (!text) return { flagged: false };
  if (SPLIT_WORD.test(text)) return { flagged: true, reason: "zero-width chars" };
  const t = text.replace(INVISIBLE, "").normalize("NFKC");
  for (const [re, reason] of PATTERNS) if (re.test(t)) return { flagged: true, reason };
  for (const m of t.match(BLOB) ?? []) if (isBlob(m)) return { flagged: true, reason: "encoded blob" };
  return { flagged: false };
}

/** Longer than this, a text is checked one sentence / line at a time (site terms), so one bad line does not hide all of it. */
const WHOLE_MAX = 300;

/**
 * Page text as it may enter a prompt: a flagged short text (a label) becomes HIDDEN_TEXT; a long text (terms) keeps
 * its clean sentences and hides only the flagged ones. `reasons`: one code word per hidden piece (for the run note).
 */
export function scrubPageText(text: string): { text: string; reasons: string[] } {
  if (text.length <= WHOLE_MAX) {
    const f = flagInjection(text);
    return f.flagged ? { text: HIDDEN_TEXT, reasons: [f.reason!] } : { text, reasons: [] };
  }
  const reasons: string[] = [];
  const out = text.split(/(?<=[.!?\n])/).map((part) => {
    const f = flagInjection(part);
    if (!f.flagged) return part;
    reasons.push(f.reason!);
    return /\n$/.test(part) ? `${HIDDEN_TEXT}\n` : `${HIDDEN_TEXT} `;
  });
  return { text: reasons.length ? out.join("") : text, reasons };
}
