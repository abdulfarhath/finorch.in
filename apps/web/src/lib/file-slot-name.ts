/**
 * H1 (R2): a file slot name (`file.<snake>`) is shown to the AI (explorer prompt, file_names) and saved in the recipe
 * (`saves_file`), so it may hold NO value of the user. A control's label can ("Download GSTR-2B 27ABCDE1234F1Z5").
 * Rules, all structural (owner rule: no word lists). fix5 H-1: a slot never holds more than the explorer already sees.
 *   0. the label is first MASKED the way the explorer's page table is (`check.mask`: this run's, the profile's and every
 *      other value of the user, exact + word-start prefix, = withoutSessionText); the masked parts are dropped;
 *   1. then a user-wide check (anyValueCheck: bind hashes of every run, the profile, chats and old sessions; case and
 *      spaces do not count). The label is split on every non letter/digit char (space, `_`, `@`, `.`, `'`, ...) and EVERY
 *      contiguous window of words is tested (no 6-word cap; WINDOW_CAP windows, past it the rest is dropped = fail
 *      closed) in two forms: the words joined by a space AND the original label text spanning the window (punctuation
 *      kept, so "R. K. Sharma", "A.B. Traders", "ramesh@corp.in", "O'Brien" are found);
 *   2. every space-separated word with IDENTIFIER_DIGITS (3) or more digits is dropped (a GSTIN, PAN, ARN, challan or
 *      reference number always has them; a form name like `GSTR-2B` or `26AS` keeps its word, so the slot stays meaningful);
 *   3. nothing left: `file.download_<n>`, n = the step's position (chosen by code, never read from the page).
 */
import { STORED_FILE_SLOT_RE, anyValueCheck, runValueTags, type Tx } from "@orchesh/db";
import { startsWithTags, textHash } from "@orchesh/snapshot";
import { nameFrom } from "./engine/step-saver";

/** "Is this text a value the user holds?" (anyValueCheck from @orchesh/db; sync once built). `mask` = the explorer's label masking (rule 0). */
export type ValueCheck = ((words: string) => boolean) & { mask?: (label: string) => string };
const NO_VALUES: ValueCheck = () => false;

/** `check` with the explorer's label masking attached. */
export const withMask = (check: (words: string) => boolean, mask: (label: string) => string): ValueCheck => Object.assign((w: string) => check(w), { mask });

/** A check that asks the underlying check once per distinct (lower-cased) text; `mask` is kept. fix5 M-1. */
export function memoCheck(check: ValueCheck): ValueCheck {
  const memo = new Map<string, boolean>();
  return withMask((w) => {
    const k = w.toLowerCase();
    const hit = memo.get(k);
    if (hit !== undefined) return hit;
    const r = check(w);
    memo.set(k, r);
    return r;
  }, check.mask ?? ((l) => l));
}

/**
 * The explorer-equivalent guard for a run: the user-wide value check with the run's label masking (rule 0). Built once by
 * the caller, only when a slot is made (fix5 M-1). Hashes only (R2).
 */
export async function slotGuard(tx: Tx, userId: string, runId: string): Promise<ValueCheck> {
  const check = await anyValueCheck(tx, userId);
  const { exact, prefix } = await runValueTags(tx, runId);
  const mask = (t: string) => {
    const n = exact.get(textHash(t));
    return n ? `[${n}]` : startsWithTags(t, prefix);
  };
  return memoCheck(withMask(check, mask));
}

/** Total windows tested in one label; past it the remaining words are dropped (fail closed). */
export const WINDOW_CAP = 400;
/** Total joined forms tested for one stored slot name. */
const FORM_CAP = 12000;
/** A stored slot name has lost its punctuation: windows are tried joined with each of these (and a trailing dot). */
const JOINS = [" ", "", ".", ". ", "-", "'", "@", "_"];
/** Windows of up to this many parts try every mix of JOINS between parts; longer ones only the same join throughout. */
const MIX_PARTS = 4;
/** A stored slot part with this many digits looks like an identifier (not `gstr2b`, `download_3`). */
const IDENTIFIER_DIGITS = 3;
const digits = (w: string) => w.match(/\d/g)?.length ?? 0;
const TAG = /\[[^[\]]*\]/g;

interface Part { text: string; start: number; end: number; tok: number; tokEnd: number }
const partsOf = (text: string): Part[] => {
  const out: Part[] = [];
  let tok = -1;
  let last = -1;
  for (const m of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const start = m.index!;
    if (last < 0 || /\s/.test(text.slice(last, start))) tok++;
    last = start + m[0].length;
    out.push({ text: m[0], start, end: last, tok, tokEnd: last });
  }
  for (const p of out) {
    let e = p.end; // the end of the whitespace-separated word, so a value's trailing punctuation ("Ltd.") is in the raw form
    while (e < text.length && /\S/.test(text[e]!)) e++;
    p.tokEnd = e;
  }
  return out;
};

/** The forms of parts[i..i+n) a stored slot name could have come from (rules above), joined with JOINS. */
function* mixedForms(words: string[]): Generator<string> {
  const g = words.length - 1;
  if (g === 0) { yield words[0]!; yield `${words[0]}.`; return; }
  const gaps = g + 1 <= MIX_PARTS ? JOINS : null;
  if (!gaps) { for (const j of JOINS) { const f = words.join(j); yield f; yield `${f}.`; } return; }
  const idx = new Array<number>(g).fill(0);
  for (;;) {
    let f = words[0]!;
    for (let k = 0; k < g; k++) f += JOINS[idx[k]!] + words[k + 1]!;
    yield f;
    yield `${f}.`;
    let k = g - 1;
    while (k >= 0 && ++idx[k]! === JOINS.length) idx[k--] = 0;
    if (k < 0) return;
  }
}

/** Which parts lie in a window the check calls a value. `raw` = the text the parts came from (rule 1's second form). */
function dropHeld(parts: Part[], check: ValueCheck, raw?: string): boolean[] {
  const drop = parts.map(() => false);
  let windows = 0;
  let forms = 0;
  for (let i = 0; i < parts.length; i++) {
    for (let n = 1; i + n <= parts.length; n++) {
      const win = parts.slice(i, i + n);
      let hit = false;
      if (raw !== undefined) {
        if (++windows > WINDOW_CAP) { for (let k = i; k < parts.length; k++) drop[k] = true; return drop; }
        hit = check(win.map((p) => p.text).join(" ")) || check(raw.slice(win[0]!.start, win[n - 1]!.end)) || check(raw.slice(win[0]!.start, win[n - 1]!.tokEnd));
      } else {
        for (const f of mixedForms(win.map((p) => p.text))) {
          if (++forms > FORM_CAP) { drop.fill(true); return drop; }
          if (check(f)) { hit = true; break; }
        }
      }
      if (hit) for (let k = i; k < i + n; k++) drop[k] = true;
    }
  }
  return drop;
}

const unmasked = (label: string, check: ValueCheck) => (check.mask ? check.mask(label).replace(TAG, " ") : label);

/** Does a free text (a file name, a label) hold a value of the user, in any window of its words? (rule 1) */
export function textHoldsValue(text: string, check: ValueCheck): boolean {
  const c = memoCheck(check);
  return dropHeld(partsOf(text), c, text).some(Boolean);
}

/** The words of `label` that hold no value (rules 0-2). A word whose punctuation parts are all safe stays whole (`GSTR-2B`). */
export function valueFreeWords(label: string, check: ValueCheck = NO_VALUES): string[] {
  const c = memoCheck(check);
  const text = unmasked(label, c);
  const parts = partsOf(text);
  const drop = dropHeld(parts, c, text);
  const out: string[] = [];
  for (const t of text.matchAll(/\S+/g)) {
    const word = t[0];
    if (digits(word) >= IDENTIFIER_DIGITS) continue;
    const mine = parts.map((p, k) => ({ p, k })).filter(({ p }) => p.start >= t.index! && p.end <= t.index! + word.length);
    if (!mine.length) continue;
    if (!mine.some(({ k }) => drop[k])) out.push(word);
    else out.push(...mine.filter(({ k }) => !drop[k]).map(({ p }) => p.text));
  }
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
 * Does a stored slot name look like it holds a value? Rule 2 on its parts; rule 1 on EVERY window of its parts joined
 * the ways a value's punctuation could have been (space, none, `.`, `. `, `-`, `'`, `@`, `_`, any mix up to MIX_PARTS
 * parts, with and without a trailing dot) through the same check (case does not count). The slot has lost the original
 * punctuation, so a value with a mix longer than that is not recoverable here: creation (masked label) is the main guard
 * and this one covers slots saved by older versions. Fail closed (bad name, too many forms).
 */
export function slotHoldsValue(slot: string, check: ValueCheck): boolean {
  if (!STORED_FILE_SLOT_RE.test(slot)) return true;
  const parts = partsOf(slot.slice("file.".length).replace(/_/g, " "));
  if (parts.some((p) => digits(p.text) >= IDENTIFIER_DIGITS)) return true;
  return dropHeld(parts, check).some(Boolean);
}

/** Total checks one listing may spend over all its slots; past it the remaining slots are not listed (fail closed). */
export const LIST_CHECK_CAP = 2000;

/**
 * fix7 (MED-2, D-dl-fix7-2): the cheap check for LISTING stored slots to the AI (every explorer turn, up to 50 slots, inside
 * a transaction). Every stored slot was made by the guarded builder (fileSlotFromLabel), so the full mixed-join search of
 * slotHoldsValue is not needed here: only every window of the slot's parts joined by a space (the form the builder tested)
 * plus the identifier-digits rule. `budget` is shared by all slots of one call (LIST_CHECK_CAP checks; spent = unsafe).
 * True = safe to list.
 */
export function slotListSafe(slot: string, check: ValueCheck, budget: { left: number } = { left: LIST_CHECK_CAP }): boolean {
  if (!STORED_FILE_SLOT_RE.test(slot)) return false;
  const words = partsOf(slot.slice("file.".length).replace(/_/g, " ")).map((p) => p.text);
  if (words.some((w) => digits(w) >= IDENTIFIER_DIGITS)) return false;
  for (let i = 0; i < words.length; i++) {
    for (let n = 1; i + n <= words.length; n++) {
      if (--budget.left < 0) return false;
      if (check(words.slice(i, i + n).join(" "))) return false;
    }
  }
  return true;
}

/**
 * Round 5 MED-A: the slot a step the owner did by hand (UPLOAD) is saved with. The one session file's name is the owner's
 * own file name ("ramesh@corp.in statement.pdf" -> file.ramesh_corp_in_statement): it is the slot only when the full
 * check finds no value of the user in it; otherwise (or with 0 or 2+ files) the guarded builder names it from the label.
 */
export function manualUploadSlot(files: readonly { name: string }[], label: string | undefined, guard: ValueCheck, position: number): string {
  if (files.length === 1 && !slotHoldsValue(files[0]!.name, guard)) return files[0]!.name;
  return fileSlotFromLabel(label ?? "upload", guard, position);
}

/**
 * Round 6 L2: `saves_file` is set by code only (training finish(), from download rows named by the guarded builder). A
 * recipe the AI writer returns (Teach, demo) never carries one: it is dropped here.
 */
export function withoutAiSavesFile<T extends { saves_file?: string }>(steps: readonly T[]): T[] {
  return steps.map((st) => {
    if (st.saves_file === undefined) return st;
    const { saves_file: _drop, ...rest } = st;
    return rest as T;
  });
}
