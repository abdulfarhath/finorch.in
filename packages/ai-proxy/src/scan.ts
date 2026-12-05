/**
 * Outgoing request scan (T1, R10). Every string in the request is checked for Indian PII shapes and
 * every canary value. Any hit blocks the call (fail closed). Only pattern names are reported, never the text.
 */
import { CANARY_VALUES } from "@orchesh/shared";

/**
 * GSTIN, PAN and IFSC use explicit lookaround boundaries, not `\b` (Flowprint India pack): `_` is a word
 * character, so `\b` misses an id inside a file name such as `AST_ABCDE1234F_Notice.pdf`. IFSC is upper
 * case only (as printed); with `i` it would match ordinary words such as `page0header`.
 */
const PII: readonly [string, RegExp][] = [
  ["gstin", /(?<![A-Za-z0-9])\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z](?![A-Za-z0-9])/i],
  ["pan", /(?<![A-Za-z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Za-z0-9])/i],
  ["ifsc", /(?<![A-Za-z0-9])[A-Z]{4}0[A-Z0-9]{6}(?![A-Za-z0-9])/],
  ["aadhaar", /(?<!\d)[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?!\d)/],
  ["mobile", /(?<![\d+])(?:\+?91[ -]?)?[6-9]\d{9}(?!\d)/],
  ["email", /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/i],
  ["account", /(?<!\d)\d{9,18}(?!\d)/],
];

/**
 * Machine ids that are not PII: UUIDs (row ids) and 16-hex page signatures that hold at least one letter.
 * Their digit runs matched the account / mobile / aadhaar shapes at random and blocked calls that carry them
 * (found in the real-browser test: page signature `12e632535359a6c9` blocked Teach). They are cut out before
 * the shape tests only; the canary test still sees the full text. An all-digit run is never cut, so a real
 * account or Aadhaar number still blocks (fail closed).
 */
const MACHINE_IDS = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[0-9a-f]*[a-f])[0-9a-f]{16})\b/gi;

const CANARIES = CANARY_VALUES.map((v) => v.toLowerCase());

/** Every string leaf of a value (request params, tool input). */
export function* strings(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (v && typeof v === "object") for (const x of Object.values(v)) yield* strings(x);
}

/** Names of the patterns that hit; empty = clean. */
export const scanPii = (texts: Iterable<string>): string[] => {
  const hits = new Set<string>();
  for (const t of texts) {
    const shapes = t.replace(MACHINE_IDS, " ");
    for (const [kind, re] of PII) if (re.test(shapes)) hits.add(kind);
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
  for (const [kind, re] of PII) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    for (const m of shapes.matchAll(g)) {
      const index = m.index ?? 0;
      if (out.some((o) => index < o.index + o.match.length && o.index < index + m[0].length)) continue; // first shape wins
      out.push({ kind, match: text.slice(index, index + m[0].length), index });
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
