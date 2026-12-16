/**
 * FIND: the text helpers of the skill finder. Pure (no DB, no AI, no `@/` imports). NO word lists, synonym tables or
 * concept tables live in this folder (no-word-list guard in find.bench.ts): a word means what its letters say, and the
 * user's own past picks (order_phrasings) and the one description written at save carry every other way to say it.
 */

/** Lower-case words of `s`: letters and digits of any script, everything else is a space. */
export const words = (s: string): string[] =>
  s.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}{}_]+/u).filter(Boolean);

/** The text as one normal line: its words joined by one space. */
export const norm = (s: string): string => words(s).join(" ");

/** Character trigrams of every word (a word is padded: "^hi$"), as one set. Words of one letter count as one gram. */
export function grams(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of words(s)) {
    if (w.startsWith("{")) continue; // a value slot is not text
    const p = `^${w}$`;
    if (p.length <= 3) { out.add(p); continue; }
    for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  }
  return out;
}

/** The share of `a`'s grams that `b` holds (0..1). An empty `a` holds nothing. */
export function coverage(a: Set<string>, b: Set<string>): number {
  if (!a.size) return 0;
  let n = 0;
  for (const g of a) if (b.has(g)) n++;
  return n / a.size;
}

/** The label words of a host without its last label ("web.chat-app.test" -> chatapp, web). */
export const hostLabels = (host: string): string[] => host.toLowerCase().split(".").slice(0, -1).filter(Boolean);

/**
 * A text as one quoted DATA string for a prompt: JSON-quoted, cut to `max`, and `<` / `>` written as \u003c / \u003e, so a
 * skill name or a page label can never close or open a prompt tag (`</skills>`, `</skill>`). Still plain JSON.
 */
export const quoted = (s: string, max = 80): string => JSON.stringify(s.slice(0, max)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
