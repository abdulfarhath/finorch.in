// F7: the small side panel. Every element the script needs is in the page; the parts moved to the app are gone;
// the panel still sends every run control the worker answers.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const html = readFileSync(new URL("../static/sidepanel.html", import.meta.url), "utf8").replace(/<!--[\s\S]*?-->/g, " ");
const script = readFileSync(new URL("./sidepanel.ts", import.meta.url), "utf8");

test("every id the panel script looks up is in sidepanel.html", () => {
  const ids = [...script.matchAll(/byId<[^>]+>\("([a-z-]+)"\)/g)].map((m) => m[1]!);
  assert.ok(ids.length >= 10, "the scan finds the lookups");
  for (const id of ids) assert.match(html, new RegExp(`id="${id}"`), id);
});

test("the panel keeps the header, the step line, one button, stop and open app", () => {
  for (const id of ["conn", "step", "btn-primary", "btn-stop", "open-app"]) assert.match(html, new RegExp(`id="${id}"`), id);
  assert.match(html, /id="conn"[^>]*role="status"/, "the connection word is announced");
  assert.match(html, /id="live"[^>]*role="status"/, "state changes are announced");
  assert.equal((html.match(/btn--primary/g) ?? []).length, 1, "ONE primary button");
});

test("the parts that live in the app are gone from the panel", () => {
  for (const gone of ["dispatch", "steps-list", "evidence", "i am stuck", "this browser", "allowed sites", "btn-pause", "btn-takeover", "btn-skip", "btn-redo"])
    assert.doesNotMatch(html, new RegExp(gone), gone);
  assert.doesNotMatch(script, /buildDispatch|getEvidence/);
});

test("the run controls the worker answers are still sent: continue, stuck_done, resume, stop, activity", () => {
  for (const t of ["continue", "stuck_done", "resume", "stop", "activity"]) assert.match(script, new RegExp(`t: "${t}"`), t);
});
