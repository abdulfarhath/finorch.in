// Live run 7 (wiki-open-l2): the page a run ended on, for the done sentence. Pure: no DB, no AI.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { SnapEl } from "@orchesh/snapshot";
import { endPageFor, endPageOf, noteEndPage } from "./end-page";

const el = (id: number, role: SnapEl["role"], label?: string, more: Partial<SnapEl> = {}): SnapEl => ({ id, role, ...(label ? { label } : {}), ...more });

test("endPageOf: the heading the address names, else the first heading on screen; value tags never", () => {
  // Wikipedia puts its menus' headings before the article's own: the address picks "Charminar".
  const wiki = { url_path: "/wiki/Charminar", els: [el(1, "heading", "Main menu"), el(2, "heading", "Contents"), el(3, "heading", "Charminar"), el(4, "heading", "History")] };
  assert.deepEqual(endPageOf(wiki, "en.wikipedia.org"), { host: "en.wikipedia.org", heading: "Charminar" });
  const twoWords = { url_path: "/wiki/Golconda_Fort", els: [el(1, "heading", "Contents"), el(2, "heading", "Golconda Fort")] };
  assert.equal(endPageOf(twoWords, "en.wikipedia.org")?.heading, "Golconda Fort");
  // No match in the address: the first heading on screen (one off screen is last).
  const yt = { url_path: "/watch", els: [el(1, "heading", "Sidebar", { off: true }), el(2, "heading", "Jai Ho - Full Song"), el(3, "heading", "Comments")] };
  assert.equal(endPageOf(yt, "www.youtube.com")?.heading, "Jai Ho - Full Song");
  // A tagged heading (a value of the run) is never a name; no heading: the host only; no host: nothing.
  assert.deepEqual(endPageOf({ url_path: "/chat", els: [el(1, "heading", "[session.contact]")] }, "web.whatsapp.com"), { host: "web.whatsapp.com" });
  assert.deepEqual(endPageOf(undefined, "demoqa.com"), { host: "demoqa.com" });
  assert.equal(endPageOf(wiki, undefined), null);
  assert.equal(endPageOf({ url_path: "/wiki/%E0%A4", els: [el(1, "heading", "Charminar")] }, "en.wikipedia.org")?.heading, "Charminar", "a bad escape: the first heading");
});

test("noteEndPage / endPageFor: kept per run in this process; null notes nothing", () => {
  noteEndPage("run-a", { host: "en.wikipedia.org", heading: "Charminar" });
  noteEndPage("run-b", null);
  assert.deepEqual(endPageFor("run-a"), { host: "en.wikipedia.org", heading: "Charminar" });
  assert.equal(endPageFor("run-b"), undefined);
});

test("D-pop7e: endPageOf keeps the end address's query values (decoded, at most 3, none too long)", () => {
  const ae = { url_path: "/products?search=tshirt", els: [el(1, "heading", "Category"), el(2, "heading", "Brands"), el(3, "heading", "Searched Products")] };
  assert.deepEqual(endPageOf(ae, "automationexercise.com"), { host: "automationexercise.com", heading: "Category", query: ["tshirt"] });
  assert.deepEqual(endPageOf({ url_path: "/s?k=running+shoes&ref=nb_sb_noss&x=", els: [] }, "www.amazon.in")?.query, ["running shoes", "nb_sb_noss"]);
  assert.deepEqual(endPageOf({ url_path: "/results?search_query=jai%20ho#t", els: [] }, "www.youtube.com")?.query, ["jai ho"]);
  assert.equal(endPageOf({ url_path: `/q?x=${"a".repeat(61)}&y=%E0%A4`, els: [] }, "x.test")?.query, undefined, "too long or a bad escape: none");
});

test("live run 10 (docs-three-pages): a page file's extension is no word of its heading", () => {
  // nodejs.org/docs/latest/api/url.html: the site header's heading first, then the module's own.
  const node = { url_path: "/docs/latest/api/url.html", els: [el(1, "heading", "Node.js v26.15.0 documentation"), el(2, "heading", "Table of contents"), el(3, "heading", "URL"), el(4, "heading", "URL strings and URL objects")] };
  assert.equal(endPageOf(node, "nodejs.org")?.heading, "URL");
  assert.equal(endPageOf({ ...node, url_path: "/docs/latest/api/" }, "nodejs.org")?.heading, "Node.js v26.15.0 documentation", "no file name: the first heading");
});
