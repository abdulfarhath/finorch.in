/**
 * H1 (R2): a file slot name (`file.<snake>`) is shown to the AI (explorer prompt, file_names) and saved in the recipe
 * (`saves_file`), so it may hold NO value of the run. A control's label can ("Download GSTR-2B 27ABCDE1234F1Z5").
 * Rules, all structural (owner rule: no word lists):
 *   1. a word of the label that is a value of the run (the codebase's own check: textHash in the run's held value
 *      hashes, as manualLabels / seenOf use; any run of up to MAX_WINDOW words, so "Fakecorp Testing" is caught) is dropped;
 *   2. every word with IDENTIFIER_DIGITS (3) or more digits is dropped (a GSTIN, PAN, ARN, challan or reference number
 *      always has them; a form name like `GSTR-2B` or `26AS` keeps its word, so the slot stays meaningful);
 *   3. nothing left: `file.download_<n>`, n = the step's position (chosen by code, never read from the page).
 */
import { textHash } from "@orchesh/snapshot";
import { STORED_FILE_SLOT_RE } from "@orchesh/db";
import { nameFrom } from "./engine/step-saver";

const MAX_WINDOW = 6;
/** A stored slot part with this many digits looks like an identifier (not `gstr2b`, `download_3`). */
const IDENTIFIER_DIGITS = 3;
const core = (t: string) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
const hit = (held: ReadonlySet<string>, seg: string) => held.has(textHash(seg)) || held.has(textHash(core(seg)));

/** The words of `label` that hold no value (rules 1 and 2). */
export function valueFreeWords(label: string, held: ReadonlySet<string>): string[] {
  const words = label.split(/\s+/).filter(Boolean);
  const drop = words.map((w) => (w.match(/\d/g)?.length ?? 0) >= IDENTIFIER_DIGITS);
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; n <= MAX_WINDOW && i + n <= words.length; n++) {
      if (hit(held, words.slice(i, i + n).join(" "))) for (let k = i; k < i + n; k++) drop[k] = true;
    }
  }
  return words.filter((_, i) => !drop[i]);
}

/** The slot for a download control labelled `label` at step number `position` (rule 3 when nothing safe remains). */
export function fileSlotFromLabel(label: string | undefined, held: ReadonlySet<string>, position: number): string {
  const words = label ? valueFreeWords(label, held) : [];
  const n = Number.isInteger(position) && position > 0 && position < 1000 ? position : 1;
  if (!words.length) return `file.download_${n}`;
  const slot = nameFrom("file", words.join(" "));
  return slot === "file.value" ? `file.download_${n}` : slot;
}

/**
 * Does a stored slot name look like it holds a value? (rule 2 on its parts, rule 1 on the case forms a value can have
 * once snake-cased). Slots made by fileSlotFromLabel never do; this guards slots saved by older versions. Fail closed.
 */
export function slotHoldsValue(slot: string, held: ReadonlySet<string>): boolean {
  if (!STORED_FILE_SLOT_RE.test(slot)) return true;
  const parts = slot.slice("file.".length).split("_").filter(Boolean);
  if (parts.some((p) => (p.match(/\d/g)?.length ?? 0) >= IDENTIFIER_DIGITS)) return true;
  const forms = (w: string) => [w, w.toUpperCase(), w.charAt(0).toUpperCase() + w.slice(1)];
  for (let i = 0; i < parts.length; i++) {
    for (let n = 1; n <= MAX_WINDOW && i + n <= parts.length; n++) {
      const seg = parts.slice(i, i + n);
      // lower, upper and Capitalised forms of each word (the case a value was typed in is not stored in a slot name)
      for (const f of [0, 1, 2]) if (held.has(textHash(seg.map((w) => forms(w)[f]).join(" ")))) return true;
    }
  }
  return false;
}
