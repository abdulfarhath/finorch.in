/**
 * L1 (8 Dec 2026): "which saved skill reads close to this order?" Pure code, no DB, no network, no model.
 *
 * Method: NO word lists (owner, 8 Dec: "remove the table"). A text is cut into words and each word into character
 * trigrams; words and trigrams are hashed into a fixed vector; cosine compares two vectors. So only shared letters
 * and words count ("download gstr2b" and "Download GSTR-2B" overlap; "msg chinnu" and "Chat message sending" mostly
 * do not). The result is a HINT only: it marks a line in the list the model reads. The AI picks the skill from the
 * full saved list (D-rev21), code never picks by this score. Everything runs inside our server (India data rule).
 *
 * R2/R3: only LABELS go in: the skill's name, its sites and the step labels saved with it (templates such as
 * `{contact}`, never a value), and the order's own words (already PII-scanned when they entered the chat).
 */

export const DIMS = 384;
export const METHOD = "trigram-v2";

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Words of a text: lower case, no accents, a `{template}` is no word, a host or a dashed word is also read in its parts. */
export function tokens(text: string): string[] {
  const words = norm(text).replace(/\{[^}]*\}/g, " ").split(/[^a-z0-9.-]+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, "")).filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    const parts = /[.-]/.test(w) ? [w, ...w.split(/[.-]/)] : [w];
    for (const p of parts) if (p.length > 1) out.push(p.replace(/s$/, "")); // a plural is the same word
  }
  return out;
}

const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
};

/** The hashed vector of a text (L2-normalised; the zero vector for a text with no content). */
export function embed(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const add = (f: string, w: number) => { v[fnv(f) % DIMS]! += w; };
  for (const t of tokens(text)) {
    add(`w:${t}`, 1);
    const p = `^${t}$`;
    for (let i = 0; i + 3 <= p.length; i++) add(`g:${p.slice(i, i + 3)}`, 0.25);
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n === 0 ? v : v.map((x) => x / n);
}

export const cosine = (a: readonly number[], b: readonly number[]) => {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!;
  return s;
};

/**
 * The text of a skill that is embedded: name, sites and step labels (templates). Labels only, never values.
 * `steps`: the recipe's steps (target labels and ops); only `target.label[0]` is read.
 */
export function skillDoc(s: { name: string; sites: readonly string[]; steps?: readonly { target?: { label: readonly string[] } | undefined; op?: string | undefined }[] }): string {
  const labels = (s.steps ?? []).map((x) => x.target?.label?.[0]).filter((l): l is string => !!l && !/^#/.test(l)).slice(0, 40);
  return [s.name, ...s.sites, ...labels].join(" . ");
}

/** The hint bar: a skill at or above it is marked in the list the model reads. Never decides alone (measured; see the bench table). */
export const LIKELY = 0.3;

export interface Scored { id: string; score: number }

/** Scores `order` against skills' vectors; best first. */
export function rank(order: string, skills: readonly { id: string; vec: readonly number[] }[]): Scored[] {
  const o = embed(order);
  return skills.map((s) => ({ id: s.id, score: cosine(o, s.vec) })).sort((a, b) => b.score - a.score);
}
