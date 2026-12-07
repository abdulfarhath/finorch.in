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
  /**
   * CORE3-A2: like the real site, a suggestion list opens while the search box is typed in, and the first press on the
   * Search button only closes it (the page changes, the search does not run). Enter in the box searches.
   */
  suggest?: boolean;
  /** CORE3-A2: the page ignores Enter in the box (a form submit with no pressed button is cancelled); the Search button works. */
  enterIgnored?: boolean;
}

export interface YtState {
  readonly opts: { sponsored: boolean; titles: Record<string, readonly string[]>; suggest: boolean; enterIgnored: boolean };
  loads: number;
  /** Video id -> title of every result row shown so far (the watch page reads it). */
  readonly videos: Map<string, string>;
}

export function ytWorld(o: YtOptions = {}): YtState {
  return { opts: { sponsored: o.sponsored ?? false, titles: o.titles ?? {}, suggest: o.suggest ?? false, enterIgnored: o.enterIgnored ?? false }, loads: 0, videos: new Map() };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const idOf = (title: string) => Buffer.from(title).toString("base64url").slice(0, 24);

/** The result titles for a query, in page order (the Sponsored row first when on). */
export function ytResults(s: YtState, q: string): { id: string; title: string; sponsored: boolean }[] {
  const query = q.trim();
  const base = s.opts.titles[query.toLowerCase()] ?? [`${query} (official video)`, `${query} lyrics`, `${query} live`, `Best of ${query}`];
  const rows = base.map((title) => ({ id: idOf(title), title, sponsored: false }));
  return s.opts.sponsored ? [{ id: idOf(`ad ${query}`), title: `${query} remix (ad)`, sponsored: true }, ...rows] : rows;
}

const shell = (title: string, main: string, suggest = false, enterIgnored = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:14px system-ui;margin:0}header{padding:8px;border-bottom:1px solid #ccc}main{padding:12px}li{margin:6px 0}</style></head><body>
<header><form action="/results" method="get" role="search"><input type="text" name="search_query" aria-label="Search" autocomplete="off">
<button type="submit">Search</button></form></header><main>${main}</main>
<script>
(() => {
  const box = document.querySelector('input[name="search_query"]');
  box.addEventListener("change", () => { try { window.__fixture && window.__fixture.log("typed", { box: "search", text: box.value }); } catch (e) { /* host hook */ } });
  ${enterIgnored ? `document.querySelector("form").addEventListener("submit", (e) => { if (!e.submitter) e.preventDefault(); });` : ""}
  ${suggest ? `
  const list = document.createElement("ul");
  list.setAttribute("aria-label", "Suggestions");
  list.innerHTML = '<li role="option">suggestion one</li><li role="option">suggestion two</li>';
  box.addEventListener("input", () => { if (!list.isConnected) box.after(list); });
  document.querySelector('button[type="submit"]').addEventListener("click", (e) => {
    if (list.isConnected) { e.preventDefault(); list.remove(); }
  });` : ""}
})();
</script></body></html>`;

/** The HTML for `path` (with its query string). Increments the load count. */
export function ytPage(s: YtState, pathAndQuery: string): { html: string; status: number } {
  s.loads += 1;
  const u = new URL(pathAndQuery, "https://youtube.test");
  if (u.pathname === "/") return { html: shell("YouTube test", `<h1>YouTube test</h1><p>Search for a video.</p>`, s.opts.suggest, s.opts.enterIgnored), status: 200 };
  if (u.pathname === "/results") {
    const q = u.searchParams.get("search_query") ?? "";
    const found = ytResults(s, q);
    for (const r of found) s.videos.set(r.id, r.title);
    const rows = found.map((r) =>
      `<li class="result">${r.sponsored ? `<span class="ad">Sponsored</span> ` : ""}<a href="/watch?v=${r.id}" title="${esc(r.title)}">${esc(r.title)}</a></li>`).join("");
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
