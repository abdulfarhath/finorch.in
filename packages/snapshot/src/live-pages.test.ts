// Live run 6 (main 7927a49): page shapes from the real sites, through the real page reader (jsdom -> fromDom -> snapshot),
// not hand-made rows. Markup trimmed from the live pages; only the parts that decide the reading are kept.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { snapshot, toBudgetTable } from "./core.ts";
import { fromDom, type DomLike } from "./dom.ts";

const { JSDOM } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { body: unknown } } };
};
const live = (html: string, url: string) => snapshot(fromDom(new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as DomLike), { url }).snapshot;

// github.com/expressjs/express/blob/master/package.json (React code view): breadcrumb, file actions, the read-only code
// textarea, and the screen-reader announcer GitHub keeps on every React page: an EMPTY role="alert" region (&nbsp; only).
const GH_BLOB = `
<div class="sr-only mt-n1" id="screenReaderAnnouncementDiv" role="alert" data-testid="screenReaderAnnouncementDiv" aria-live="assertive">&nbsp;</div>
<header><a href="/" aria-label="Homepage">GitHub</a><button>Sign in</button></header>
<nav aria-label="Repository"><a href="/expressjs/express">Code</a><a href="/expressjs/express/issues">Issues</a></nav>
<div id="repos-file-tree"><h2>Files</h2><a href="/expressjs/express/blob/master/index.js">index.js</a>
<a href="/expressjs/express/blob/master/package.json" aria-current="page">package.json</a></div>
<div id="repos-sticky-header"><nav aria-label="Breadcrumbs"><a href="/expressjs/express">express</a></nav>
<h1 class="sr-only" id="file-name-id-wide">package.json</h1></div>
<button>Code</button><button>Blame</button><a href="/expressjs/express/raw/master/package.json">Raw</a>
<button aria-label="Copy raw content">Copy</button><button aria-label="Download raw content">Download</button>
<textarea id="read-only-cursor-text-area" aria-label="file content" readonly>{ "name": "express" }</textarea>`;

test("live run 6 (gh-file): GitHub's empty announcer alert is no error on the blob page", () => {
  const s = live(GH_BLOB, "https://github.com/expressjs/express/blob/master/package.json");
  assert.deepEqual(s.els.filter((e) => e.role === "error"), [], "no error row: a DONE here is not refused for 'the page shows 1 error'");
  assert.equal(s.url_path, "/expressjs/express/blob/master/package.json");
  assert.ok(s.els.some((e) => e.role === "heading" && e.label === "package.json"), "the file's heading is read");
  assert.doesNotMatch(toBudgetTable(s).text, /\berror\b/);
});

test("an alert with words is still an error; a blank alert is none", () => {
  const said = live(`<div role="alert">Email is not valid</div><input aria-label="Email">`, "https://x.test/form");
  assert.deepEqual(said.els.filter((e) => e.role === "error").map((e) => e.label), ["Email is not valid"]);
  const blank = live(`<div role="alert"> </div><div role="alert"><span></span></div><input aria-label="Email">`, "https://x.test/form");
  assert.equal(blank.els.filter((e) => e.role === "error").length, 0);
  assert.deepEqual(blank.els.map((e) => e.role), ["textbox"]);
});
