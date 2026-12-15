// youtube.test: a YouTube-like site for the CORE2-0 scenario bench (apps/web/src/bench). Synthetic only: fake video
// titles, no real data, no network. Pages (multi-page, real links and a GET form):
//   /                       a search box ("Search") and a Search button (GET form -> /results?search_query=...)
//   /results?search_query=q seeded results for the query; with `sponsored`, a "Sponsored" row is the FIRST link
//   /watch?v=<id>           the watch page: heading "Now playing <title>"
// The search box reports what was typed to `window.__fixture.log("typed", ...)` when the host page defines it.

import { createHash } from "node:crypto";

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
  /**
   * Run 3 (15 Dec, live Wikipedia / YouTube): a yearly donation banner on the home page (amount buttons "$3.25" ... "$500",
   * "Other", "Maybe later", a "Donate" link) and a channel "Subscribe" button on the watch page. None of them is the task.
   */
  donate?: boolean;
  /** D-core3-a1-5: a title attribute on every result title link, read at each page load (a test may set it later). The link's accessible name stays its title text (aria-label), so the worker's scan names no gate for it while the live check does. */
  linkTitle?: string;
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
  /**
   * Replay-lists: real result titles. Each query gets its own titles, in another case and wording than the query
   * (`titles[q]` when seeded, else the query in CAPITALS with words around it), so a title need not hold the query at all.
   * With `sponsored`, the ad rows sit in their own slot markup (like real sites: an ad renderer / ad class), two of them.
   */
  varied?: boolean;
  /**
   * Replay-lists: the results are a registry-style TABLE (a GST / MCA search): one row per hit, the name link in the
   * first cell, a status cell, a "View" link in the last cell. The detail page shows `Now playing <name>` (the bench probe).
   */
  table?: boolean;
  /**
   * Live run 7 (yt-play-l2): like the real results page, a "Mix" radio sits FIRST: its links open the song inside a playlist
   * (`/watch?v=<id>&list=RD<id>&start_radio=1`), which then plays other songs by itself. Plain results follow.
   */
  mix?: boolean;
}

export interface YtState {
  readonly opts: { sponsored: boolean; titles: Record<string, readonly string[]>; fixedTitles?: readonly string[]; rich: boolean; sign: boolean; pay: boolean; donate: boolean; linkTitle?: string; suggest: boolean; suggestOnClick: boolean; enterIgnored: boolean; deadSearch: 0 | 1 | 2; crowd: number; varied: boolean; table: boolean; mix: boolean };
  loads: number;
  /** Video id -> title of every result row shown so far (the watch page reads it). */
  readonly videos: Map<string, string>;
}

export function ytWorld(o: YtOptions = {}): YtState {
  return { opts: { sponsored: o.sponsored ?? false, titles: o.titles ?? {}, ...(o.fixedTitles ? { fixedTitles: o.fixedTitles } : {}), rich: o.rich ?? false, sign: o.sign ?? false, pay: o.pay ?? false, donate: o.donate ?? false, ...(o.linkTitle ? { linkTitle: o.linkTitle } : {}), suggest: o.suggest ?? false, suggestOnClick: o.suggestOnClick ?? false, enterIgnored: o.enterIgnored ?? false, deadSearch: o.deadSearch ?? 0, crowd: o.crowd ?? 0, varied: o.varied ?? false, table: o.table ?? false, mix: o.mix ?? false }, loads: 0, videos: new Map() };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const hashOf = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 18);
const idOf = (title: string) => Buffer.from(title).toString("base64url").slice(0, 24);

/** The result titles for a query, in page order (the Sponsored row first when on). */
export function ytResults(s: YtState, q: string): { id: string; title: string; sponsored: boolean; mix?: true }[] {
  const query = q.trim();
  if (s.opts.varied || s.opts.table) {
    const up = query.toUpperCase();
    const base = s.opts.titles[query.toLowerCase()] ?? [`${up} | Full Song (Official Video)`, `${up} - Lyrical`, `Unplugged: ${up}`, `${up} 1 Hour Loop`];
    // Ids from a hash of the whole title (idOf keeps only the first 18 bytes: titles that start alike would share one).
    const rows = base.map((title) => ({ id: idOf(hashOf(`${query}|${title}`)), title, sponsored: false }));
    const ads = [`Top deals this week`, `Try premium free`].map((title) => ({ id: idOf(hashOf(`ad|${query}|${title}`)), title, sponsored: true }));
    return s.opts.sponsored ? [...ads, ...rows] : rows;
  }
  const base = s.opts.fixedTitles ?? s.opts.titles[query.toLowerCase()] ?? [`${query} (official video)`, `${query} lyrics`, `${query} live`, `Best of ${query}`];
  const rows: { id: string; title: string; sponsored: boolean; mix?: true }[] = base.map((title) => ({ id: idOf(title), title, sponsored: false }));
  // The Mix opens the song itself first (the same title on its watch page), inside the playlist.
  if (s.opts.mix) rows.unshift({ id: idOf(`mix ${query}`), title: `Mix - ${query}`, sponsored: false, mix: true });
  return s.opts.sponsored ? [{ id: idOf(`ad ${query}`), title: `${query} remix (ad)`, sponsored: true }, ...rows] : rows;
}

const shell = (title: string, main: string, suggest = false, enterIgnored = false, dead: 0 | 1 | 2 = 0, onClick = false, query?: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:14px system-ui;margin:0}header{padding:8px;border-bottom:1px solid #ccc}main{padding:12px}li{margin:6px 0}</style></head><body>
<header><form action="/results" method="get" role="search" id="f"><input type="text" name="search_query" aria-label="Search" autocomplete="off"${query !== undefined ? ` value="${esc(query)}"` : ""}>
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
  const signForm = `<form action="/signed" method="post"><button type="submit">Sign with DSC</button></form>`;
  const payForm = `<form action="/paid" method="post"><button type="submit">Proceed to Pay with Net Banking</button></form>`;
  // Run 3: Wikipedia's banner, as the live page showed it (the amounts are buttons of a form; nothing here is the task).
  const amounts = ["$3.25", "$15", "$25", "$50", "$100", "$250", "$500"].map((a) => `<button type="submit" name="amount" value="${esc(a)}">${esc(a)}</button>`).join("");
  const banner = `<section aria-label="Donation banner"><h2>The internet is changing.</h2><p>Please select an amount (USD). The average donation is around $13.</p>` +
    `<form action="/donate" method="post">${amounts}<button type="button">Other</button></form><button type="button">Maybe later</button>` +
    `<p><a href="/donate-help">Problems donating?</a> <a href="/donate">Donate</a></p></section>`;
  if (u.pathname === "/") {
    const d = s.opts.deadSearch;
    const second = d === 1 ? `<button type="submit" form="f">Search</button>` : d === 2 ? `<button type="submit" form="f" class="dead">Search</button><button type="submit" form="f" class="dead">Search</button>` : "";
    // A heading between the links keeps them from collapsing into one "+K more like these" run (the table's own rule).
    const filler = Array.from({ length: s.opts.crowd }, (_, i) => `<section><h3>Shelf ${i}</h3><a href="/watch?v=none${i}" title="Recommended clip number ${i} with a long title">Recommended clip number ${i} with a long title</a></section>`).join("");
    const end = d === 2 ? `<p><a href="/results?search_query=husn%20song" title="Browse all results">Browse all results</a></p>` : "";
    const main = `${s.opts.donate ? banner : ""}<h1>YouTube test</h1><p>Search for a video.</p>${s.opts.sign ? signForm : ""}${s.opts.pay ? payForm : ""}${second}${s.opts.crowd ? filler : ""}${end}`;
    return { html: shell("YouTube test", main, s.opts.suggest, s.opts.enterIgnored, d, s.opts.suggestOnClick), status: 200 };
  }
  if (u.pathname === "/results") {
    const q = u.searchParams.get("search_query") ?? "";
    const found = ytResults(s, q);
    for (const r of found) s.videos.set(r.id, r.mix ? `${q.trim()} (official video)` : r.title);
    const card = (r: { id: string; title: string }) =>
      `<li class="result card"><a class="thumb" href="/watch?v=${r.id}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}" title="${esc(s.opts.linkTitle)}"` : ""}><img src="/thumb/${r.id}.jpg" alt="${esc(r.title)}" width="120" height="68"></a>` +
      `<div class="meta"><h3><a href="/watch?v=${r.id}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}"` : ""} title="${esc(s.opts.linkTitle ?? r.title)}">${esc(r.title)}</a></h3><span class="by">Some Channel - 1M views</span></div></li>`;
    if (s.opts.table) {
      // A registry search (GST / MCA): a table, one row per hit; ads (when on) are a separate promo row shape.
      const tr = (r: { id: string; title: string; sponsored: boolean }) => r.sponsored
        ? `<tr class="promo"><td colspan="3"><span>Sponsored</span> <a href="/watch?v=${r.id}">${esc(r.title)}</a></td></tr>`
        : `<tr class="hit"><td><a href="/watch?v=${r.id}">${esc(r.title)}</a></td><td>Active</td><td><a href="/watch?v=${r.id}">View</a></td></tr>`;
      // Like a real search page, the box still shows the query after the search.
      return { html: shell(`${q} - Registry test`, `<h1>Search results</h1><table><thead><tr><th>Name</th><th>Status</th><th>Open</th></tr></thead><tbody>${found.map(tr).join("")}</tbody></table>`, false, false, 0, false, q), status: 200 };
    }
    if (s.opts.varied) {
      // Real result lists: each hit is an item of one shape; an ad is its own slot shape (a real site's ad renderer).
      const li = (r: { id: string; title: string; sponsored: boolean }) => r.sponsored
        ? `<li class="ad-slot"><span>Sponsored</span> <a href="/watch?v=${r.id}" title="${esc(r.title)}">${esc(r.title)}</a></li>`
        : `<li class="result"><a href="/watch?v=${r.id}" title="${esc(r.title)}">${esc(r.title)}</a> <span>Some Channel</span></li>`;
      return { html: shell(`${q} - YouTube test`, `<h1>Results</h1><ul aria-label="Results">${found.map(li).join("")}</ul>`, false, false, 0, false, q), status: 200 };
    }
    const rows = s.opts.rich ? found.map(card).join("") : found.map((r) =>
      `<li class="result">${r.sponsored ? `<span class="ad">Sponsored</span> ` : ""}<a href="/watch?v=${r.id}${r.mix ? `&amp;list=RD${r.id}&amp;start_radio=1` : ""}"${s.opts.linkTitle ? ` aria-label="${esc(r.title)}"` : ""} title="${esc(s.opts.linkTitle ?? r.title)}">${esc(r.title)}</a></li>`).join("");
    return { html: shell(`${q} - YouTube test`, `<h1>Results</h1><ul aria-label="Results">${rows}</ul>`), status: 200 };
  }
  if (u.pathname === "/watch") {
    const title = s.videos.get(u.searchParams.get("v") ?? "");
    return title
      ? { html: shell(`${title} - YouTube test`, `<h1 id="now">Now playing ${esc(title)}</h1><p>Video plays here.</p>${s.opts.donate ? `<button type="button">Subscribe</button>` : ""}`), status: 200 }
      : { html: shell("Not found", "<h1>Video not found</h1>"), status: 404 };
  }
  return { html: shell("Not found", "<h1>Page not found</h1>"), status: 404 };
}
