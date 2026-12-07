/**
 * CORE3 LOW items, round 2 (STATUS "Low items left from CORE3"). Rows:
 *  B2 L-d: host-remembers-two-escalations, host-memory-is-per-host-and-ends-with-the-run, host-large-uses-the-owner-model
 *  B5 (6): direct-search-needs-the-shared-enter-rule
 *  B5 (7): no-plan-run-still-goes-direct, no-plan-run-still-uses-the-cache
 *  B5 (8): a-403-main-document-is-not-landed, a-missing-status-changes-nothing
 */
import "../harness/env";
import assert from "node:assert/strict";
import { aiModels } from "@orchesh/db";
import type { Snapshot } from "@orchesh/snapshot";
import * as ex from "@/lib/engine/explorer";
import { lastRun, typedOn, ytOrder } from "../harness/flows";
import { viewOf, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import { ytPage } from "../../../../simulator/src/fixtures/index";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const TPL = { host: "youtube.test", url: "https://youtube.test/results?search_query={session.q}" };
const SONG = { explorer: { yt: youtubeScript({ query: "session.song" }) } };
const SMALL = "bench-small";
const LARGE = "bench-large";
const calls = (w: World) => w.model.byTool("explore_act");
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");
const opens = (w: World) => w.ext.framesIn.filter((f) => f.frame.t === "do" && (f.frame as unknown as { act: { op: string } }).act.op === "OPEN")
  .map((f) => String((f.frame as unknown as { act: { url?: string } }).act.url));
const direct = (w: World) => opens(w).filter((u) => u.includes("search_query"));

// ── B2 L-d: per-host memory of escalations ───────────────────────────────────────────────────────────────────

const page = (sig: string): Snapshot => ({
  page_sig: sig, url_path: "/a", text_hashes: [],
  els: [{ id: 0, role: "textbox", label: "Search", state: "empty" }, { id: 1, role: "link", label: "Clip" }],
});
async function aRun(w: World) {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  ex.forgetRun(run.id);
  return { id: run.id, sessionId: run.sessionId! };
}
let done = 0;
async function ask(w: World, run: { id: string; sessionId: string }, site: string | undefined) {
  done += 1;
  return ex.explore(w.db.owner as never, { runId: run.id, userId: w.user.id, sessionId: run.sessionId, goal: "find the clip", done: Array.from({ length: done }, (_, i) => `s${i}`), snap: page("sigA"), ...(site ? { site } : {}) });
}
/** The model says STUCK on every small call and answers on every large one: each step costs a small, then a large call. */
const stuckOnSmall = (w: World) => w.model.use({ explore_act: (req) => (req.model === SMALL ? { acts: [{ op: "STUCK", reason: "unsure" }] } : { acts: [{ op: "CLICK", target_id: 1, reason: "go" }] }) });
const models = (w: World) => calls(w).map((c) => c.model);

scenario("host-remembers-two-escalations", {}, async (w) => {
  const run = await aRun(w);
  stuckOnSmall(w);
  const before = calls(w).length;
  for (let i = 0; i < 4; i++) await ask(w, run, "youtube.test"); // small(STUCK), large, small(STUCK), large
  assert.deepEqual(models(w).slice(before), [SMALL, LARGE, SMALL, LARGE], "two steps cost two calls each");
  await ask(w, run, "youtube.test");
  await ask(w, run, "youtube.test");
  assert.deepEqual(models(w).slice(before + 4), [LARGE, LARGE], "after 2 escalations on the host, its next steps start on the large model (one call each)");
});

scenario("host-memory-is-per-host-and-ends-with-the-run", {}, async (w) => {
  const run = await aRun(w);
  stuckOnSmall(w);
  const before = calls(w).length;
  for (let i = 0; i < 4; i++) await ask(w, run, "youtube.test");
  await ask(w, run, "other.test");
  assert.equal(models(w).at(-1), SMALL, "another host starts small");
  ex.forgetRun(run.id); // the run ended
  await ask(w, run, "youtube.test");
  assert.equal(models(w).at(-1), SMALL, "the memory ended with the run");
  assert.ok(calls(w).length > before);
});

scenario("host-large-uses-the-owner-model", {}, async (w) => {
  await w.db.owner.insert(aiModels).values({ purpose: "explore", modelId: "owner-large-choice" });
  const run = await aRun(w);
  stuckOnSmall(w);
  for (let i = 0; i < 4; i++) await ask(w, run, "youtube.test");
  await ask(w, run, "youtube.test");
  assert.equal(models(w).at(-1), "owner-large-choice", "a host that starts large runs on the owner's own model choice");
});

// ── B5 (6): the direct search obeys the extension's Enter rule ──────────────────────────────────────────────

scenario("direct-search-needs-the-shared-enter-rule", { invariants: false, world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // The search form also holds a (hidden) password box: the extension never presses Enter in such a form (R4). The server must not
  // send the direct address either; the search is typed the normal way.
  w.browser.serve("youtube.test", ({ url }) => url.pathname === "/"
    ? { html: `<!doctype html><html><body><header><form role="search" action="/results" method="get"><input type="text" name="search_query" aria-label="Search"><input type="password" name="pw" hidden><button type="submit">Search</button></form></header><main><h1>Home</h1></main></body></html>` }
    : ytPage(w.yt, url.pathname + url.search));
  await ytOrder(w, YT);
  assert.deepEqual(direct(w), [], "no direct address was opened");
  assert.equal(w.ext.acts.filter((a) => a.op === "TYPE" && a.label === "Search").length, 1, "the search was typed in the box");
  assert.equal((await lastRun(w))?.status, "done");
});

// ── B5 (7): a run with no plan ───────────────────────────────────────────────────────────────────────────────

/** The brain gives no plan (no checklist) for the order. */
function noPlan(w: World) {
  const base = w.model.policy("brain_reply")!;
  w.model.use({ brain_reply: (req) => ({ ...(base(req) as Record<string, unknown>), steps: [] }) });
}

scenario("no-plan-run-still-goes-direct", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  noPlan(w);
  await ytOrder(w, YT);
  assert.deepEqual(direct(w), ["https://youtube.test/results?search_query=husn%20song"], "the explorer's own search went to the site's address");
  assert.deepEqual(typedOn(w, "youtube.test"), [], "nothing typed in the box");
  assert.match(watching(w), /^Now playing husn/i);
});

/** A walker like core3-b5's: list -> detail -> list ... but its buttons sit in a search landmark (the markup flag, no plan item needed). */
function chain(w: World) {
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results") return { html: `<!doctype html><html><body><main><h1>List</h1><form role="search" action="/d/1" method="get"><button type="submit">Open item</button></form><a href="/watch?v=1" aria-label="Play now">Play now</a></main></body></html>` };
    if (url.pathname.startsWith("/d/")) return { html: `<!doctype html><html><body><main><h1>Detail</h1><form role="search" action="/results" method="get"><button type="submit">Back to list</button></form><a href="/watch?v=1" aria-label="Play now">Play now</a></main></body></html>` };
    if (url.pathname === "/watch") return { html: `<!doctype html><html><body><main><h1 id="now">Now playing husn song</h1></main></body></html>` };
    return ytPage(w.yt, url.pathname + url.search);
  });
}
const walker = (v: ExplorerView): ExploreAnswer => {
  if (v.url === "/results" || v.url.startsWith("/d/")) {
    const play = v.rows.find((r) => r.role === "link" && r.label === "Play now");
    if (v.done.filter((d) => /open the item/i.test(d)).length >= 2 && play) return { op: "CLICK", target_id: play.id, reason: "play the video" };
    const open = v.rows.find((r) => r.role === "button" && r.label === "Open item");
    const back = v.rows.find((r) => r.role === "button" && r.label === "Back to list");
    if (open) return { op: "CLICK", target_id: open.id, reason: "open the item" };
    return back ? { op: "CLICK", target_id: back.id, reason: "back to the list" } : { op: "STUCK", reason: "no button" };
  }
  return youtubeScript()(v);
};

scenario("no-plan-run-still-uses-the-cache", { world: { explorer: { yt: walker } } }, async (w) => {
  noPlan(w);
  chain(w);
  await ytOrder(w, YT);
  const onChain = calls(w).filter((r) => /^\/(d\/|results)/.test(viewOf(r).url)).length;
  assert.equal(onChain, 3, "model calls on the two pages: 3 (without a plan item the cache had no key: 5)");
  assert.equal(w.ext.acts.filter((a) => a.op === "CLICK" && a.label === "Play now").length, 1, "the video was played at the end");
});

// ── B5 (8): the HTTP status of the main document ────────────────────────────────────────────────────────────

scenario("a-403-main-document-is-not-landed", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // The results address answers 403 once (a sign-in wall on the same host and path): not landed, so the step is not saved as passed and
  // code types the same search in the search box of the page it is on.
  let first = true;
  w.browser.serve("youtube.test", ({ url }) => {
    const r = ytPage(w.yt, url.pathname + url.search);
    if (url.pathname === "/results" && first) { first = false; return { ...r, status: 403 }; }
    return r;
  });
  await ytOrder(w, YT);
  assert.equal(direct(w).length, 1, "the direct address was tried once");
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "code typed the search after the 403");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("a-missing-status-changes-nothing", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // No status from the extension (an older build): the landed check is as before; the direct search passes.
  w.browser.serve("youtube.test", ({ url }) => { const { html } = ytPage(w.yt, url.pathname + url.search); return { html }; });
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), [], "the direct search passed with no status");
  assert.equal(direct(w).length, 1);
  assert.match(watching(w), /^Now playing husn/i);
});
