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
