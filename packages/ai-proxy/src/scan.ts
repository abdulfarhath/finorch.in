/**
 * Outgoing request scan (T1, R10). Every string in the request is checked for Indian PII shapes and
 * every canary value. Any hit blocks the call (fail closed). Only pattern names are reported, never the text.
 */
import { CANARY_VALUES, gstinCheckChar, panEntityValid, verhoeffValid } from "@orchesh/shared";

/**
 * GSTIN, PAN and IFSC use explicit lookaround boundaries, not `\b` (Flowprint India pack): `_` is a word
 * character, so `\b` misses an id inside a file name such as `AST_ABCPE1234F_Notice.pdf`. IFSC is upper
 * case only (as printed); with `i` it would match ordinary words such as `page0header`.
 *
 * G4 (D-146): a shape alone no longer blocks PAN, GSTIN and Aadhaar; its check must pass too, to cut false
 * blocks (codes, file names, reference numbers). A shape whose check fails still blocks when a context word is
 * within CONTEXT_REACH characters of it (fail closed: an id with a typo next to "PAN" is still an id).
 *   - gstin: mod-36 check character, or a GST context word. Check fails: the PAN inside it is tested as a PAN.
 *   - pan: 4th character is an entity type (P C H F A T B L J G), or a PAN context word.
 *   - aadhaar: Verhoeff check digit, or an Aadhaar context word. Check fails: a plain 12-digit run is left to the
 *     account shape (it still blocks); a run in groups (`2345 6789 0123`, the printed form, also a card number's
 *     first 12 digits) is reported as `account`, so it still blocks.
 * Mobile, email, account and canary checks are unchanged.
 *
 * Context word lists: patterns adapted from presidio (MIT), the IN_PAN and IN_AADHAAR recognizers
 * (microsoft/presidio, presidio-analyzer predefined_recognizers); the GSTIN list is ours. See THIRD_PARTY_NOTICES.md.
 */
const CONTEXT_REACH = 30;
const AADHAAR_CONTEXT = /(?<![a-z])(?:aadhaa?r|adhaar|uidai|uid)(?![a-z])/i;
const GSTIN_CONTEXT = /(?<![a-z])(?:gstin|gst\s*(?:no|num|number|id|reg(?:istration)?)|goods and services tax)(?![a-z])/i;
const PAN_CONTEXT = /(?<![a-z])(?:pan|permanent account number)(?![a-z])/i;

/** Text within CONTEXT_REACH characters of a match (both sides, the match included). */
const near = (text: string, index: number, length: number) =>
  text.slice(Math.max(0, index - CONTEXT_REACH), index + length + CONTEXT_REACH);

/**
 * One shape: its kind, its regex and, for checked ids, `judge` -> the kind to report (it may differ, see above)
 * or null when the match is not an id. `around` is the text near the match.
 */
type Shape = readonly [kind: string, re: RegExp, judge?: (match: string, around: string) => string | null];

const judgePan = (m: string, around: string) => (panEntityValid(m) || PAN_CONTEXT.test(around) ? "pan" : null);

const PII: readonly Shape[] = [
  ["gstin", /(?<![A-Za-z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z](?![A-Za-z0-9])/i, (m, around) => {
    const g = m.toUpperCase();
    if (gstinCheckChar(g.slice(0, 14)) === g[14] || GSTIN_CONTEXT.test(around)) return "gstin";
    return judgePan(g.slice(2, 12), around);
  }],
  ["pan", /(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/i, judgePan],
  ["ifsc", /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/],
  ["aadhaar", /(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/, (m, around) => {
    if (verhoeffValid(m.replace(/\D/g, "")) || AADHAAR_CONTEXT.test(around)) return "aadhaar";
    return /\D/.test(m) ? "account" : null; // a plain run: the account shape below catches it
  }],
  ["mobile", /(?<![\d+])(?:\+?91[ -]?)?[6-9]\d{9}(?!\d)/],
  ["email", /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i],
  ["account", /(?<!\d)\d{9,18}(?!\d)/],
];

/** Every accepted match of one shape in `text`: the kind to report, where it is and how long. */
function* matchesOf([kind, re, judge]: Shape, text: string): Generator<{ kind: string; index: number; length: number }> {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    const index = m.index ?? 0;
    const k = judge ? judge(m[0], near(text, index, m[0].length)) : kind;
    if (k) yield { kind: k, index, length: m[0].length };
  }
}

/**
 * Machine ids that are not PII: UUIDs (row ids) and 16-hex page signatures that hold at least one letter.
 * Their digit runs matched the account / mobile / aadhaar shapes at random and blocked calls that carry them
 * (found in the real-browser test: page signature `12e632535359a6c9` blocked Teach). They are cut out before
 * the shape tests only; the canary test still sees the full text. An all-digit run is never cut, so a real
 * account or Aadhaar number still blocks (fail closed).
 */
const MACHINE_IDS = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[0-9a-f]*[a-f])[0-9a-f]{16})\b/gi;

const CANARIES = CANARY_VALUES.map((v) => v.toLowerCase());

/**
 * Every string leaf of a value (request params, tool input). L6: only a content block of `messages[].content` with
 * type "image" is skipped (Q6: base64 of a verified masked PNG, apps/web lib/ai/shot.ts); an object that merely says
 * type:"image" anywhere else (a tool input, a system block, a nested value) is scanned like any other.
 */
export function* strings(v: unknown): Generator<string> {
  const msgs = v && typeof v === "object" ? (v as { messages?: unknown }).messages : undefined;
  if (!Array.isArray(msgs)) { yield* leaves(v); return; }
  for (const [k, x] of Object.entries(v as object)) {
    if (k !== "messages") { yield* leaves(x); continue; }
    for (const m of msgs) {
      const c = m && typeof m === "object" ? (m as { content?: unknown }).content : undefined;
      if (!Array.isArray(c)) { yield* leaves(m); continue; }
      for (const [mk, mv] of Object.entries(m as object)) {
        if (mk !== "content") { yield* leaves(mv); continue; }
        for (const b of c) if (!(b && typeof b === "object" && (b as { type?: unknown }).type === "image")) yield* leaves(b);
      }
    }
  }
}
function* leaves(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* leaves(x);
}

/** Names of the patterns that hit; empty = clean. */
export const scanPii = (texts: Iterable<string>): string[] => {
  const hits = new Set<string>();
  for (const t of texts) {
    // cut out with spaces of the same length, so context words keep their distance (CONTEXT_REACH)
    const shapes = t.replace(MACHINE_IDS, (m) => " ".repeat(m.length));
    for (const shape of PII) for (const m of matchesOf(shape, shapes)) hits.add(m.kind);
    const low = t.toLowerCase();
    if (CANARIES.some((c) => low.includes(c))) hits.add("canary");
  }
  return [...hits];
};

/**
 * M10 I4: where the PII shapes are in one text (kind + the matched text), for code that must store a value the user
 * typed in plain chat and mask it. Same shapes as scanPii (machine ids cut out first, so their offsets stay).
 * The caller never logs or sends the matched text anywhere but the session vault.
 */
export function findPii(text: string): { kind: string; match: string; index: number }[] {
  const shapes = text.replace(MACHINE_IDS, (m) => " ".repeat(m.length));
  const out: { kind: string; match: string; index: number }[] = [];
  for (const shape of PII) {
    for (const { kind, index, length } of matchesOf(shape, shapes)) {
      if (out.some((o) => index < o.index + o.match.length && o.index < index + length)) continue; // first shape wins
      out.push({ kind, match: text.slice(index, index + length), index });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

/** M10 I1: the text with every PII shape replaced by `mask(kind)` (value-blind prompts). */
export function maskPii(text: string, mask: (kind: string) => string): string {
  let out = "";
  let at = 0;
  for (const f of findPii(text)) {
    out += text.slice(at, f.index) + mask(f.kind);
    at = f.index + f.match.length;
  }
  return out + text.slice(at);
}

/** CORE3-A2: the plain word a masked PII shape becomes in an outgoing request ("[number]", "[email]"). */
export const MASK_WORD: Record<string, string> = {
  account: "[number]", aadhaar: "[number]", mobile: "[number]", email: "[email]", pan: "[tax id]", gstin: "[tax id]", ifsc: "[bank code]",
};

/**
 * CORE3-A2 (plan row 9): an outgoing request is MASKED, not refused. Every PII shape in the texts the model reads (the
 * system prompt, user turns, tool results) becomes `[number]` / `[email]` / ..., so a page with a long number (an
 * order id, a phone) no longer ends the call and sends the run to the user. R2 stays: the AI still never sees the
 * shape, and a canary (a real session value) is NOT masked here: the scan after it still refuses the call.
 * Assistant turns are left as they are (thinking blocks carry signatures that must come back unchanged).
 * Returns a new params object (the input is not changed) and how many shapes were masked (a count, never the text).
 */
export function maskRequest<P extends { system?: unknown; messages: unknown[] }>(params: P): { params: P; masked: number } {
  let masked = 0;
  const mask = (t: string) => maskPii(t, (k) => { masked++; return MASK_WORD[k] ?? "[number]"; });
  const text = (v: unknown): unknown => {
    if (typeof v === "string") return mask(v);
    if (Array.isArray(v)) return v.map(text);
    if (v && typeof v === "object") {
      const b = v as Record<string, unknown>;
      if (b.type === "text" && typeof b.text === "string") return { ...b, text: mask(b.text) };
      if (b.type === "tool_result") return { ...b, content: text(b.content) };
      // CORE3 B2: the model's own earlier answers stay in a growing chat; a number in its step words is masked there too.
      if (b.type === "tool_use") return { ...b, input: deep(b.input) };
    }
    return v;
  };
  const deep = (v: unknown): unknown => {
    if (typeof v === "string") return mask(v);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)]));
    return v;
  };
  return {
    params: {
      ...params,
      ...(params.system !== undefined ? { system: text(params.system) } : {}),
      messages: params.messages.map((m) => (m && typeof m === "object" && ["user", "assistant"].includes((m as { role?: string }).role ?? "") ? { ...(m as object), content: text((m as { content?: unknown }).content) } : m)),
    },
    masked,
  };
}
