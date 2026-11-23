/**
 * Known values in a file's text (FX4.5 d, DATA_MODEL §4): regex + the shared validators, no AI.
 * Distinctive formats (PAN, GSTIN with checksum, TAN, CIN, email) are taken anywhere; loose ones (IFSC, PIN code,
 * mobile, DIN, dates) only right after their label, so a random number is never saved as a value.
 *
 * PRIVACY: values found here go straight to putSessionValue (encrypted); never logged, never sent to the AI.
 */
import { zCin, zDin, zEmail, zGstin, zIfsc, zMobile, zPan, zPin, zTan } from "@orchesh/shared";

export interface Found {
  /** Value name without a numeric suffix (`session.pan`); a second PAN becomes `session.pan_2` when saved. */
  base: string;
  label: string;
  value: string;
}

type Kind = { base: string; label: string; re: RegExp; check: (v: string) => boolean; label_re?: RegExp; norm?: (m: RegExpExecArray) => string | null };

const ok = (z: { safeParse: (v: string) => { success: boolean } }) => (v: string) => z.safeParse(v).success;
/** Not glued to other letters or digits. */
const B = "(?<![A-Z0-9])";
const E = "(?![A-Z0-9])";
const D = "(?<![0-9])";
const DE = "(?![0-9])";

/** dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy or yyyy-mm-dd -> ISO, only for a real calendar day. */
function isoDate(m: RegExpExecArray): string | null {
  const [d, mo, y] = m[4] ? [m[6]!, m[5]!, m[4]] : [m[1]!, m[2]!, m[3]!];
  const day = Number(d), month = Number(mo), year = Number(y);
  if (year < 1900 || year > 2100) return null;
  const t = new Date(Date.UTC(year, month - 1, day));
  if (t.getUTCFullYear() !== year || t.getUTCMonth() !== month - 1 || t.getUTCDate() !== day) return null;
  return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
const DATE = String.raw`${D}(?:(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})|(\d{4})-(\d{2})-(\d{2}))${DE}`;
const isIso = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

const KINDS: Kind[] = [
  { base: "session.gstin", label: "GSTIN", re: new RegExp(`${B}([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])${E}`, "g"), check: ok(zGstin) },
  { base: "session.pan", label: "PAN", re: new RegExp(`${B}([A-Z]{5}[0-9]{4}[A-Z])${E}`, "g"), check: ok(zPan) },
  { base: "session.tan", label: "TAN", re: new RegExp(`${B}([A-Z]{4}[0-9]{5}[A-Z])${E}`, "g"), check: ok(zTan) },
  { base: "session.cin", label: "CIN", re: new RegExp(`${B}([LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6})${E}`, "g"), check: ok(zCin) },
  { base: "session.email", label: "Email", re: /(?<![A-Z0-9._%+-])([A-Z0-9._%+-]{1,64}@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,24})(?![A-Z0-9-])/g, check: ok(zEmail) },
  {
    base: "session.bank_ifsc", label: "IFSC", label_re: /IFSC|IFS CODE/,
    re: new RegExp(`${B}([A-Z]{4}0[A-Z0-9]{6})${E}`, "g"), check: ok(zIfsc),
  },
  {
    base: "session.address_pin", label: "PIN code", label_re: /PIN ?CODE|(?<![A-Z])PIN(?![A-Z])|POSTAL CODE/,
    re: new RegExp(`${D}([1-9][0-9]{2} ?[0-9]{3})${DE}`, "g"), check: ok(zPin), norm: (m) => m[1]!.replace(" ", ""),
  },
  {
    base: "session.mobile", label: "Mobile", label_re: /MOBILE|(?<![A-Z])MOB(?![A-Z])|PHONE|CONTACT|(?<![A-Z])TEL(?![A-Z])/,
    re: new RegExp(`${D}(?:\\+?91[ -]?|0)?([6-9][0-9]{4} ?[0-9]{5})${DE}`, "g"), check: ok(zMobile), norm: (m) => m[1]!.replace(" ", ""),
  },
  {
    base: "session.din", label: "DIN", label_re: /(?<![A-Z])DIN(?![A-Z])|DIRECTOR IDENTIFICATION/,
    re: new RegExp(`${D}([0-9]{8})${DE}`, "g"), check: ok(zDin),
  },
  { base: "session.dob", label: "Date of birth", label_re: /DATE OF BIRTH|(?<![A-Z])D\.?O\.?B(?![A-Z])|BIRTH DATE/, re: new RegExp(DATE, "g"), check: isIso, norm: isoDate },
  { base: "session.incorporation_date", label: "Date of incorporation", label_re: /DATE OF INCORPORATION|INCORPORATED ON/, re: new RegExp(DATE, "g"), check: isIso, norm: isoDate },
  { base: "session.commencement_date", label: "Date of commencement", label_re: /DATE OF COMMENCEMENT|COMMENCEMENT DATE/, re: new RegExp(DATE, "g"), check: isIso, norm: isoDate },
];

/** How far after its label a loose value may stand (characters). */
const NEAR = 40;
const PER_KIND = 5;
const MAX_FOUND = 30;

/** Known values in `text`, each validated, distinct per name, at most 5 per kind. Order = first seen. */
export function findValues(text: string): Found[] {
  const up = text.toUpperCase().replace(/[ \t]+/g, " ");
  const out: Found[] = [];
  for (const k of KINDS) {
    const seen = new Set<string>();
    k.re.lastIndex = 0;
    for (let m = k.re.exec(up); m && seen.size < PER_KIND; m = k.re.exec(up)) {
      if (k.label_re) {
        const before = up.slice(Math.max(0, m.index - NEAR), m.index);
        if (!k.label_re.test(before)) continue;
      }
      const raw = k.norm ? k.norm(m) : m[1]!;
      if (!raw) continue;
      const value = k.base === "session.email" ? raw.toLowerCase() : raw;
      if (seen.has(value) || !k.check(value)) continue;
      seen.add(value);
      out.push({ base: k.base, label: k.label, value });
      if (out.length >= MAX_FOUND) return out;
    }
  }
  return out;
}

/** Kinds the extractor knows, for the UI note (labels only). */
export const EXTRACTED_KINDS = KINDS.map((k) => k.label);
