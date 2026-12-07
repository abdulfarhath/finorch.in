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
  /** CORE3-A2: a click in the search box opens the suggestion list too (the real site does). */
  suggestOnClick?: boolean;
  /** CORE3-A2: the page ignores Enter in the box (a form submit with no pressed button is cancelled); the Search button works. */
  enterIgnored?: boolean;
  /**
   * CORE3-A2 (ladder bench): the first Search button of the page does nothing when pressed (1), or all three Search
   * buttons of the page do (2), and then a link to the results sits at the very end of a long page. For 1 a second,
   * working Search button sits in the page body. Only the code's retry ladder gets past it.
   */
  deadSearch?: 1 | 2;
  /** CORE3-A2: this many filler links before the page's end, so the trimmed table drops the last links. */
  crowd?: number;
}

export interface YtState {
  readonly opts: { sponsored: boolean; titles: Record<string, readonly string[]>; suggest: boolean; suggestOnClick: boolean; enterIgnored: boolean; deadSearch: 0 | 1 | 2; crowd: number };
  loads: number;
  /** Video id -> title of every result row shown so far (the watch page reads it). */
  readonly videos: Map<string, string>;
}

export function ytWorld(o: YtOptions = {}): YtState {
  return { opts: { sponsored: o.sponsored ?? false, titles: o.titles ?? {}, suggest: o.suggest ?? false, suggestOnClick: o.suggestOnClick ?? false, enterIgnored: o.enterIgnored ?? false, deadSearch: o.deadSearch ?? 0, crowd: o.crowd ?? 0 }, loads: 0, videos: new Map() };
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

const shell = (title: string, main: string, suggest = false, enterIgnored = false, dead: 0 | 1 | 2 = 0, onClick = false) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:14px system-ui;margin:0}header{padding:8px;border-bottom:1px solid #ccc}main{padding:12px}li{margin:6px 0}</style></head><body>
<header><form action="/results" method="get" role="search" id="f"><input type="text" name="search_query" aria-label="Search" autocomplete="off">
<button type="submit"${dead ? ` class="dead"` : ""}>Search</button></form></header><main>${main}</main>
<script>
(() => {
  const box = document.querySelector('input[name="search_query"]');
  box.addEventListener("change", () => { try { window.__fixture && window.__fixture.log("typed", { box: "search", text: box.value }); } catch (e) { /* host hook */ } });
  ${dead ? `for (const b of document.querySelectorAll("button.dead")) b.addEventListener("click", (e) => e.preventDefault());` : ""}
  ${enterIgnored ? `document.querySelector("form").addEventListener("submit", (e) => { if (!e.submitter) e.preventDefault(); });` : ""}
  ${suggest || onClick ? `
  const list = document.createElement("ul");
  list.setAttribute("aria-label", "Suggestions");
  list.innerHTML = '<li role="option">suggestion one</li><li role="option">suggestion two</li>';
  box.addEventListener("input", () => { if (!list.isConnected) box.after(list); });
  ${onClick ? `box.addEventListener("click", () => { if (!list.isConnected) box.after(list); });` : ""}
  document.querySelector('button[type="submit"]').addEventListener("click", (e) => {
    if (list.isConnected) { e.preventDefault(); list.remove(); }
  });` : ""}
})();
</script></body></html>`;

/** The HTML for `path` (with its query string). Increments the load count. */
export function ytPage(s: YtState, pathAndQuery: string): { html: string; status: number } {
  s.loads += 1;
  const u = new URL(pathAndQuery, "https://youtube.test");
  if (u.pathname === "/") {
    const d = s.opts.deadSearch;
    const second = d === 1 ? `<button type="submit" form="f">Search</button>` : d === 2 ? `<button type="submit" form="f" class="dead">Search</button><button type="submit" form="f" class="dead">Search</button>` : "";
    // A heading between the links keeps them from collapsing into one "+K more like these" run (the table's own rule).
    const filler = Array.from({ length: s.opts.crowd }, (_, i) => `<section><h3>Shelf ${i}</h3><a href="/watch?v=none${i}" title="Recommended clip number ${i} with a long title">Recommended clip number ${i} with a long title</a></section>`).join("");
    const end = d === 2 ? `<p><a href="/results?search_query=husn%20song" title="Browse all results">Browse all results</a></p>` : "";
    const main = `<h1>YouTube test</h1><p>Search for a video.</p>${second}${s.opts.crowd ? filler : ""}${end}`;
    return { html: shell("YouTube test", main, s.opts.suggest, s.opts.enterIgnored, d, s.opts.suggestOnClick), status: 200 };
  }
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
