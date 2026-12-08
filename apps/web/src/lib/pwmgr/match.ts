/**
 * Feature #12: does a saved item's URL belong to the page's site? Shared by every adapter so Bitwarden and 1Password
 * pick logins the same way. Pure; no lists of words or domains: the host itself decides.
 *
 * 2 = the same host. 1 = the item names a parent domain of the page (`gst.gov.in` for `services.gst.gov.in`), at a
 * dot boundary and with at least two labels. 0 = not this site (another host, a bad URL, a scheme other than http(s)).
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
  if (item.split(".").length >= 2 && page.endsWith(`.${item}`)) return 1;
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
