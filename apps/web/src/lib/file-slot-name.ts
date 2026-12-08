/**
 * H1 (R2): a file slot name (`file.<snake>`) is shown to the AI (explorer prompt, file_names) and saved in the recipe
 * (`saves_file`), so it may hold NO value of the run. A control's label can ("Download GSTR-2B 27ABCDE1234F1Z5").
 * Rules, all structural (owner rule: no word lists):
 *   1. a word of the label that is a value the USER holds anywhere (fix3 H-A: the codebase's own user-wide check,
 *      anyValueCheck = bind hashes of every run, the profile, chats and old sessions; case and spaces do not count)
 *      is dropped. The label is split on spaces AND punctuation (' , / - . ( ) :) and every window of up to MAX_WINDOW
 *      words is tested, so "Fakecorp Testing", "Ramesh Kumar's" and "Ramesh  Kumar,Pune" are caught;
 *   2. every space-separated word with IDENTIFIER_DIGITS (3) or more digits is dropped (a GSTIN, PAN, ARN, challan or
 *      reference number always has them; a form name like `GSTR-2B` or `26AS` keeps its word, so the slot stays meaningful);
 *   3. nothing left: `file.download_<n>`, n = the step's position (chosen by code, never read from the page).
 */
import { STORED_FILE_SLOT_RE } from "@orchesh/db";
import { nameFrom } from "./engine/step-saver";

/** "Is this text a value the user holds?" (anyValueCheck from @orchesh/db; sync once built). */
export type ValueCheck = (words: string) => boolean;
const NO_VALUES: ValueCheck = () => false;

const MAX_WINDOW = 6;
/** A stored slot part with this many digits looks like an identifier (not `gstr2b`, `download_3`). */
const IDENTIFIER_DIGITS = 3;
const PUNCT = /[\s'’",;/\\\-–.():]+/u;
const digits = (w: string) => w.match(/\d/g)?.length ?? 0;

/** Windows of up to MAX_WINDOW consecutive `parts` that the check calls a value: which parts to drop. */
function dropHeld(parts: string[], check: ValueCheck): boolean[] {
  const drop = parts.map(() => false);
  for (let i = 0; i < parts.length; i++) {
    for (let n = 1; n <= MAX_WINDOW && i + n <= parts.length; n++) {
      if (check(parts.slice(i, i + n).join(" "))) for (let k = i; k < i + n; k++) drop[k] = true;
    }
  }
  return drop;
}

/** The words of `label` that hold no value (rules 1 and 2). A word whose punctuation parts are all safe stays whole (`GSTR-2B`). */
export function valueFreeWords(label: string, check: ValueCheck = NO_VALUES): string[] {
  const tokens = label.split(/\s+/).filter(Boolean).filter((t) => digits(t) < IDENTIFIER_DIGITS);
  const subs = tokens.map((t) => t.split(PUNCT).filter(Boolean));
  const flat = subs.flat();
  const drop = dropHeld(flat, check);
  let at = 0;
  const out: string[] = [];
  subs.forEach((parts, i) => {
    const mine = drop.slice(at, at + parts.length);
    at += parts.length;
    if (!parts.length) return;
    if (!mine.some(Boolean)) out.push(tokens[i]!);
    else out.push(...parts.filter((_, k) => !mine[k]));
  });
  return out;
}

/** The slot for a download control labelled `label` at step number `position` (rule 3 when nothing safe remains). */
export function fileSlotFromLabel(label: string | undefined, check: ValueCheck, position: number): string {
  const words = label ? valueFreeWords(label, check) : [];
  const n = Number.isInteger(position) && position > 0 && position < 1000 ? position : 1;
  if (!words.length) return `file.download_${n}`;
  const slot = nameFrom("file", words.join(" "));
  return slot === "file.value" ? `file.download_${n}` : slot;
}

/**
 * Does a stored slot name look like it holds a value? Same rules as creation (rule 2 on its parts, rule 1 on windows of
 * its parts through the SAME check; the check ignores case, so a snake-cased value is found). Slots made by
 * fileSlotFromLabel never do; this guards slots saved by older versions. Fail closed.
 */
export function slotHoldsValue(slot: string, check: ValueCheck): boolean {
  if (!STORED_FILE_SLOT_RE.test(slot)) return true;
  const parts = slot.slice("file.".length).split("_").filter(Boolean);
  if (parts.some((p) => digits(p) >= IDENTIFIER_DIGITS)) return true;
  return dropHeld(parts, check).some(Boolean);
}
