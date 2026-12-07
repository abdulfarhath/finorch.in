// youtube.test: a YouTube-like site for the CORE2-0 scenario bench (apps/web/src/bench). Synthetic only: fake video
// titles, no real data, no network. Pages (multi-page, real links and a GET form):
//   /                       a search box ("Search") and a Search button (GET form -> /results?search_query=...)
//   /results?search_query=q seeded results for the query; with `sponsored`, a "Sponsored" row is the FIRST link
//   /watch?v=<id>           the watch page: heading "Now playing <title>"
// The search box reports what was typed to `window.__fixture.log("typed", ...)` when the host page defines it.

export interface YtOptions {
  /** A "Sponsored" result row on top of the results (an ad whose title also holds the query words). */
  sponsored?: boolean;
  /** Extra seeded titles per query (lower case query). */
  titles?: Record<string, readonly string[]>;
  /** D-core3-a1-3: the same titles for every query (a result list the query does not decide). */
  fixedTitles?: readonly string[];
  /** D-core3-a1-3: YouTube-like cards: a thumbnail link (image with alt) plus a heading that holds the title link. */
  rich?: boolean;
  /** D-core3-a1-3: the home page also shows a real signing control (a "Sign with DSC" button in a form). */
  sign?: boolean;
  /** D-core3-a1-5: the home page shows a real payment button with a long label ("Proceed to Pay with Net Banking"). */
  pay?: boolean;
  /** D-core3-a1-5: a title attribute on every result title link, read at each page load (a test may set it later). The link's accessible name stays its title text (aria-label), so the worker's scan names no gate for it while the live check does. */
  linkTitle?: string;
}

export interface YtState {
  readonly opts: { sponsored: boolean; titles: Record<string, readonly string[]>; fixedTitles?: readonly string[]; rich: boolean; sign: boolean; pay: boolean; linkTitle?: string };
  loads: number;
  /** Video id -> title of every result row shown so far (the watch page reads it). */
  readonly videos: Map<string, string>;
}

export function ytWorld(o: YtOptions = {}): YtState {
  return { opts: { sponsored: o.sponsored ?? false, titles: o.titles ?? {}, ...(o.fixedTitles ? { fixedTitles: o.fixedTitles } : {}), rich: o.rich ?? false, sign: o.sign ?? false, pay: o.pay ?? false, ...(o.linkTitle ? { linkTitle: o.linkTitle } : {}) }, loads: 0, videos: new Map() };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const idOf = (title: string) => Buffer.from(title).toString("base64url").slice(0, 24);

/** The result titles for a query, in page order (the Sponsored row first when on). */
export function ytResults(s: YtState, q: string): { id: string; title: string; sponsored: boolean }[] {
  const query = q.trim();
  const base = s.opts.fixedTitles ?? s.opts.titles[query.toLowerCase()] ?? [`${query} (official video)`, `${query} lyrics`, `${query} live`, `Best of ${query}`];
  const rows = base.map((title) => ({ id: idOf(title), title, sponsored: false }));
  return s.opts.sponsored ? [{ id: idOf(`ad ${query}`), title: `${query} remix (ad)`, sponsored: true }, ...rows] : rows;
}

const shell = (title: string, main: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:14px system-ui;margin:0}header{padding:8px;border-bottom:1px solid #ccc}main{padding:12px}li{margin:6px 0}</style></head><body>
<header><form action="/results" method="get" role="search"><input type="text" name="search_query" aria-label="Search" autocomplete="off">
<button type="submit">Search</button></form></header><main>${main}</main>
<script>
(() => {
  const box = document.querySelector('input[name="search_query"]');
  box.addEventListener("change", () => { try { window.__fixture && window.__fixture.log("typed", { box: "search", text: box.value }); } catch (e) { /* host hook */ } });
})();
</script></body></html>`;

/** The HTML for `path` (with its query string). Increments the load count. */
export function ytPage(s: YtState, pathAndQuery: string): { html: string; status: number } {
  s.loads += 1;
  const u = new URL(pathAndQuery, "https://youtube.test");
  const signForm = `<form action="/signed" method="post"><button type="submit">Sign with DSC</button></form>`;
  const payForm = `<form action="/paid" method="post"><button type="submit">Proceed to Pay with Net Banking</button></form>`;
  if (u.pathname === "/") return { html: shell("YouTube test", `<h1>YouTube test</h1><p>Search for a video.</p>${s.opts.sign ? signForm : ""}${s.opts.pay ? payForm : ""}`), status: 200 };
  if (u.pathname === "/results") {
    const q = u.searchParams.get("search_query") ?? "";
    const found = ytResults(s, q);
    for (const r of found) s.videos.set(r.id, r.title);
    const card = (r: { id: string; title: string }) =>
      `<li class="result card"><a class="thumb" href="/watch?v=${r.id}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}" title="${esc(s.opts.linkTitle)}"` : ""}><img src="/thumb/${r.id}.jpg" alt="${esc(r.title)}" width="120" height="68"></a>` +
      `<div class="meta"><h3><a href="/watch?v=${r.id}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}"` : ""} title="${esc(s.opts.linkTitle ?? r.title)}">${esc(r.title)}</a></h3><span class="by">Some Channel - 1M views</span></div></li>`;
    const rows = s.opts.rich ? found.map(card).join("") : found.map((r) =>
      `<li class="result">${r.sponsored ? `<span class="ad">Sponsored</span> ` : ""}<a href="/watch?v=${r.id}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}"` : ""} title="${esc(s.opts.linkTitle ?? r.title)}">${esc(r.title)}</a></li>`).join("");
    return { html: shell(`${q} - YouTube test`, `<h1>Results</h1><ul aria-label="Results">${rows}</ul>`), status: 200 };
  }
  if (u.pathname === "/watch") {
    const title = s.videos.get(u.searchParams.get("v") ?? "");
    return title
      ? { html: shell(`${title} - YouTube test`, `<h1 id="now">Now playing ${esc(title)}</h1><p>Video plays here.</p>`), status: 200 }
      : { html: shell("Not found", "<h1>Video not found</h1>"), status: 404 };
  }
  return { html: shell("Not found", "<h1>Page not found</h1>"), status: 404 };
}
