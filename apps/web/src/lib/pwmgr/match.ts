/**
 * Feature #12: does a saved item's URL belong to the page's site? Shared by every adapter so Bitwarden and 1Password
 * pick logins the same way. Pure; no lists of words or domains: the host itself decides.
 *
 * 2 = the same host. 1 = the item names a parent domain of the page (`gst.gov.in` for `services.gst.gov.in`), at a
 * dot boundary, with at least two labels (three under a two-letter country TLD). 0 = not this site (another host, a bad URL, a scheme other than http(s)).
 */
export function hostOf(url: string): string | null {
  const s = url.trim();
  if (!s || s.length > 2048) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  return h || null;
}

export function siteScore(itemUrl: string, pageUrl: string): 0 | 1 | 2 {
  const item = hostOf(itemUrl);
  const page = hostOf(pageUrl);
  if (!item || !page) return 0;
  if (item === page) return 2;
  // A parent domain counts only when it cannot be a shared suffix by its shape: under a two-letter country TLD
  // (gov.in, co.uk, github.io) it needs three labels, else two. No list of suffixes (owner: no word lists).
  const labels = item.split(".");
  const need = (labels.at(-1) ?? "").length === 2 ? 3 : 2;
  if (labels.length >= need && page.endsWith(`.${item}`)) return 1;
  return 0;
}

/** The best of several candidates (`urls` per candidate): highest score wins, ties keep the manager's order. */
export function bestMatch<T>(items: readonly T[], urlsOf: (t: T) => readonly string[], pageUrl: string): T | null {
  let best: T | null = null;
  let top = 0;
  for (const it of items) {
    const s = Math.max(0, ...urlsOf(it).map((u) => siteScore(u, pageUrl)));
    if (s > top) { best = it; top = s; }
  }
  return best;
}

/** Every candidate with the top score (> 0), in the given order, at most `max`. */
export function topMatches<T>(items: readonly T[], urlsOf: (t: T) => readonly string[], pageUrl: string, max: number): T[] {
  const scored = items.map((it) => ({ it, s: Math.max(0, ...urlsOf(it).map((u) => siteScore(u, pageUrl))) }));
  const top = Math.max(0, ...scored.map((x) => x.s));
  return top > 0 ? scored.filter((x) => x.s === top).map((x) => x.it).slice(0, max) : [];
}

/**
 * Every candidate that matches the site (score > 0), best score first, the manager's order kept within a score, at most
 * `max`. Review round 2: ambiguity is judged over ALL of them, not only the top tier (client A saved as the exact host
 * and clients B, C as the parent domain are three accounts, not one).
 */
export function siteMatches<T>(items: readonly T[], urlsOf: (t: T) => readonly string[], pageUrl: string, max: number): T[] {
  return items
    .map((it, i) => ({ it, i, s: Math.max(0, ...urlsOf(it).map((u) => siteScore(u, pageUrl))) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.it)
    .slice(0, max);
}
