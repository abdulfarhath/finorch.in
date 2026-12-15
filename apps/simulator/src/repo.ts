// Run 3 (15 Dec, live): a GitHub-like repository page (github.com/facebook/react as the live run saw it, signed out), for the
// bench row "githb react repo how many stars". Served by the bench on books.test under /facebook/react. The counts sit where
// GitHub puts them: in the header counters ("Star 251k", a counter span with a long aria-label), in the About side bar
// ("251k stars", the number in a <strong>), and the file list is a table. Synthetic only: no network, no real data.
import { esc, layout } from "./pages.ts";

export const REPO_STARS = "251k";

export function repoPage(path: string): { html: string; status: number } {
  if (path !== "/facebook/react") return { html: layout("Not found", "<p>This page does not exist.</p>"), status: 404 };
  const files = [".github", "compiler", "fixtures", "packages", "scripts"].map((f, i) =>
    `<tr><td><a href="/facebook/react/tree/main/${esc(f)}">${esc(f)}</a></td><td>bump ${i + 2} deps</td><td>${i + 3} days ago</td></tr>`).join("");
  const body = `<nav aria-label="Repository"><a href="/facebook/react">Code</a> <a href="/facebook/react/issues">Issues <span class="Counter">910</span></a>
<a href="/facebook/react/pulls">Pull requests <span class="Counter">836</span></a></nav>
<h1><a href="/facebook">facebook</a> / <a href="/facebook/react">react</a></h1>
<ul class="pagehead-actions">
  <li><a href="/login" aria-label="You must be signed in to change notification settings">Notifications</a></li>
  <li><a href="/login" aria-label="You must be signed in to fork a repository">Fork <span class="Counter">51.9k</span></a></li>
  <li><a href="/login" aria-label="You must be signed in to star a repository">Star <span class="Counter" aria-label="251234 users starred this repository" title="251,234">${REPO_STARS}</span></a></li>
</ul>
<table aria-label="Folders and files"><thead><tr><th>Name</th><th>Last commit message</th><th>Last commit date</th></tr></thead><tbody>${files}</tbody></table>
<aside><h2>About</h2><p>The library for web and native user interfaces.</p>
  <div><a href="/facebook/react/stargazers"><svg aria-hidden="true"></svg> <strong>${REPO_STARS}</strong> stars</a></div>
  <div><a href="/facebook/react/watchers"><svg aria-hidden="true"></svg> <strong>6.6k</strong> watching</a></div>
  <div><a href="/facebook/react/forks"><svg aria-hidden="true"></svg> <strong>51.9k</strong> forks</a></div>
</aside>`;
  return { html: layout("GitHub - facebook/react", body), status: 200 };
}
