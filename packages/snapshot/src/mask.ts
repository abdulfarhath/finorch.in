// Session-value masking of a snapshot before it goes to any AI prompt (R2 backstop). Pure TS, hashes only, no decrypt.
// Moved here from apps/web engine/explorer.ts (D-143) so the explorer and the replay resolver mask the same way.
import { fnv64Hex, fnv64PrefixScan, textHash, type Snapshot } from "./core.ts";

/** M9 H1: bindHash (salted, lower-cased value hash taken at write time) -> value name, plus the session's salt. */
export interface PrefixTags { salt: string; hashes: ReadonlyMap<string, string> }

/** Shortest word prefix that may match a value (shorter ones would tag half the page), and the longest one hashed. */
const PREFIX_MIN = 3;
const PREFIX_MAX = 48;

const HIGH_HALVES = new WeakMap<ReadonlyMap<string, string>, Set<number>>();
/** High 32 bits of each value hash (cached per map): most prefixes are dropped on one number compare. */
const highHalves = (m: ReadonlyMap<string, string>) => {
  let s = HIGH_HALVES.get(m);
  if (!s) HIGH_HALVES.set(m, (s = new Set([...m.keys()].map((h) => parseInt(h.slice(0, 8), 16)))));
  return s;
};

/**
 * M9 H1: every run of text that starts at a word start and, lower-cased, hashes like a session value (>= 3 chars)
 * is replaced, up to the end of the word it ends in, by "[starts with session.x]" ("chinnuuuuuuu" with the value
 * "chinnu"; "Chinnu Kumarr (you)" with "chinnu kumar"). The rest of the text stays. Hashes only (bindHash of the
 * value, the same salt and normalising: lower case, one space), no decrypt; the longest match at a word start wins.
 */
export function startsWithTags(text: string, prefix: PrefixTags | undefined): string {
  if (!prefix?.hashes.size || text.length < PREFIX_MIN) return text;
  // One lower-cased, one-space copy of the text, with the source index of each char and its word starts.
  let low = "";
  const at: number[] = [];
  const starts: number[] = [];
  for (let j = 0; j < text.length; ) {
    const cp = String.fromCodePoint(text.codePointAt(j)!);
    if (/\s/.test(cp)) {
      if (low && !low.endsWith(" ")) { low += " "; at.push(j); }
    } else {
      if (!low || low.endsWith(" ")) starts.push(low.length);
      for (const c of cp.toLowerCase()) { low += c; at.push(j); }
    }
    j += cp.length;
  }
  const his = highHalves(prefix.hashes);
  let out = "";
  let from = 0; // source index copied up to
  for (const w of starts) {
    if (at[w]! < from) continue; // inside a span already tagged
    let name: string | undefined;
    let len = 0;
    // The longest match wins; a hex is built only when the high half is one of a value's.
    fnv64PrefixScan(prefix.salt, low.slice(w), PREFIX_MIN, PREFIX_MAX, (hi, lo, k) => {
      if (!his.has(hi)) return;
      const n = prefix.hashes.get(fnv64Hex(hi, lo));
      if (n) { name = n; len = k; }
    });
    if (!name) continue;
    let stop = at[w + len - 1]! + 1; // source index after the last matched char
    while (stop < text.length && /\S/.test(text[stop]!)) stop++; // to the end of that word
    out += `${text.slice(from, at[w])}[starts with ${name}]`;
    from = stop;
  }
  return from ? out + text.slice(from) : text;
}

/**
 * R2 backstop: page text that equals a value of this session (the search box's text echoed as "results for <x>", a
 * chosen option) is not sent to the AI. Exact match on the normalised text hash, no decrypt. The text is replaced by
 * the value's NAME in brackets ("[session.search_query]"), not deleted: with a blank, the AI could not see that a box
 * already holds a value (it typed an old search term in a chat search and could not tell why nothing matched).
 * M9 H1: a word that starts with a value shows as "[starts with session.x]" (startsWithTags).
 * A list option equal to a value, or starting with one, is dropped instead: its place in an ordered list (states, months) would show it.
 */
// shortcut: word-start prefixes only; a value in the middle of a word ("xchinnu") still shows — upgrade: hash every substring start, not only word starts
export function withoutSessionText(snap: Snapshot, names: ReadonlyMap<string, string>, prefix?: PrefixTags): Snapshot {
  if (!names.size && !prefix?.hashes.size) return snap;
  const tag = (t: string | undefined) => {
    if (t === undefined) return undefined;
    const n = names.get(textHash(t));
    return n ? `[${n}]` : startsWithTags(t, prefix);
  };
  return {
    ...snap,
    els: snap.els.map((e) => {
      const el = { ...e };
      if (el.label !== undefined) el.label = tag(el.label);
      if (el.selected !== undefined) el.selected = tag(el.selected);
      if (el.options) el.options = el.options.filter((o) => !names.has(textHash(o)) && startsWithTags(o, prefix) === o);
      if (el.shownOptions) el.shownOptions = el.shownOptions.filter((o) => !names.has(textHash(o)) && startsWithTags(o, prefix) === o);
      return el;
    }),
  };
}
