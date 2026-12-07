/**
 * CORE3 LOW items, round 2 (STATUS "Low items left from CORE3"). Rows:
 *  B2 L-d: host-remembers-two-escalations, host-memory-is-per-host-and-ends-with-the-run, host-large-uses-the-owner-model
 *  B5 (6): direct-search-needs-the-shared-enter-rule
 *  B5 (7): no-plan-run-still-goes-direct, no-plan-run-still-uses-the-cache, a-cached-submit-never-fires-before-the-type, a-clear-button-is-never-served-from-the-cache
 *  B5 (3): a-search-box-of-another-form-on-the-site-is-typed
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

const page = (sig: string, layer = false): Snapshot => ({
  page_sig: sig, url_path: "/a", text_hashes: [],
  els: [{ id: 0, role: "textbox", label: "Search", state: "empty" }, { id: 1, role: "link", label: "Clip" }, ...(layer ? [{ id: 2, role: "button" as const, label: "Close", layer: true as const }] : [])],
});
async function aRun(w: World) {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  ex.forgetRun(run.id);
  ex.reviveRun(run.id); // the order's own run ended already; these rows drive it by hand
  return { id: run.id, sessionId: run.sessionId! };
}
let done = 0;
async function ask(w: World, run: { id: string; sessionId: string }, site: string | undefined, snap: Snapshot = page("sigA")) {
  done += 1;
  return ex.explore(w.db.owner as never, { runId: run.id, userId: w.user.id, sessionId: run.sessionId, goal: "find the clip", done: Array.from({ length: done }, (_, i) => `s${i}`), snap, ...(site ? { site } : {}) });
}
/** The tier line of the explorer's log ("small(default)", "large(host)" ...) for each call made by `fn`. */
async function tiersOf(fn: () => Promise<void>): Promise<string[]> {
  const out: string[] = [];
  const keep = console.log;
  console.log = (...a: unknown[]) => { const m = /^explore: run \S+ step \d+ (\w+\(\w+\))/.exec(a.map(String).join(" ")); if (m) out.push(m[1]!); else keep(...a); };
  try { await fn(); } finally { console.log = keep; }
  return out;
}
/** The model says STUCK on every small call and answers on every large one: each step costs a small, then a large call. */
const stuckOnSmall = (w: World) => w.model.use({ explore_act: (req) => (req.model === SMALL ? { acts: [{ op: "STUCK", reason: "unsure" }] } : { acts: [{ op: "CLICK", target_id: 1, reason: "go" }] }) });
/** STUCK on every first call of a step and an answer on the next, whatever the model names are: each step costs 2 calls. */
const stuckEveryOther = (w: World) => { let n = 0; w.model.use({ explore_act: () => (n++ % 2 === 0 ? { acts: [{ op: "STUCK", reason: "unsure" }] } : { acts: [{ op: "CLICK", target_id: 1, reason: "go" }] }) }); };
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
  ex.reviveRun(run.id); // (a new run under the same id for the test)
  await ask(w, run, "youtube.test");
  assert.equal(models(w).at(-1), SMALL, "the memory ended with the run");
  assert.ok(calls(w).length > before);
});

scenario("a-schema-failure-retried-on-large-counts-once", {}, async (w) => {
  // The small model's answer fails its schema, call() retries on the large model: one escalation. Two such steps, and the third starts large(host).
  const run = await aRun(w);
  w.model.use({ explore_act: (req) => (req.model === SMALL ? { acts: "not a list" } : { acts: [{ op: "CLICK", target_id: 1, reason: "go" }] }) });
  const tiers = await tiersOf(async () => { for (let i = 0; i < 3; i++) await ask(w, run, "youtube.test"); });
  assert.deepEqual(tiers, ["small(default)", "small(default)", "large(host)"], "each retry inside call() counts once");
});

scenario("a-new-page-type-never-counts-as-an-escalation", {}, async (w) => {
  // Large for a new page type is a rule of the page, not a small-model failure: it must not make the host large.
  const run = await aRun(w);
  w.model.use({ explore_act: () => ({ acts: [{ op: "CLICK", target_id: 1, reason: "go" }] }) });
  const tiers = await tiersOf(async () => {
    for (const snap of [page("sigA"), page("sigB", true), page("sigA"), page("sigC", true), page("sigA")]) await ask(w, run, "youtube.test", snap);
  });
  assert.deepEqual(tiers, ["small(default)", "large(new_page)", "small(default)", "large(new_page)", "small(default)"]);
});

scenario("no-separate-small-model-no-host-memory", {}, async (w) => {
  // MODEL_SMALL equal to MODEL_LARGE (or unset): a "small" call is the large model, nothing escalated, nothing remembered.
  const keep = process.env.MODEL_SMALL;
  try {
    for (const small of [process.env.MODEL_LARGE, undefined]) {
      if (small === undefined) delete process.env.MODEL_SMALL; else process.env.MODEL_SMALL = small;
      const run = await aRun(w);
      stuckEveryOther(w);
      const tiers = await tiersOf(async () => { for (let i = 0; i < 6; i++) await ask(w, run, "youtube.test"); });
      assert.ok(tiers.filter((t) => t === "large(stuck)").length >= 2, `the STUCK path ran (${tiers.join(",")})`);
      assert.ok(!tiers.some((t) => t.includes("(host)")), `no host rule (${tiers.join(",")})`);
    }
  } finally { if (keep === undefined) delete process.env.MODEL_SMALL; else process.env.MODEL_SMALL = keep; }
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

/**
 * A site with a search form (role=search): type, press Search (Enter is ignored by the page), results, "Search again" back home. With
 * `clear` the form also has a Clear button that moves to /cleared. The script types, clears once (if asked), then presses Search.
 */
function searchSite(w: World, o: { clear?: boolean; action?: string; js?: boolean } = {}) {
  const home = `<!doctype html><html><body><header><form role="search" action="${o.action ?? "/results"}" method="get"><input type="text" name="q" aria-label="Search"><button type="${o.js ? "button" : "submit"}"${o.js ? ` onclick="document.querySelector('main').innerHTML='&lt;a href=&quot;/&quot; aria-label=&quot;Reset&quot;&gt;Reset&lt;/a&gt;&lt;a href=&quot;/watch?v=1&quot; aria-label=&quot;Play&quot;&gt;Play&lt;/a&gt;'"` : ""}>Search</button>${o.clear ? `<button type="submit" form="clr">Clear</button>` : ""}</form>${o.clear ? `<form id="clr" action="/cleared" method="get"></form>` : ""}</header><main><h1>Home</h1></main><script>document.querySelector("form").addEventListener("submit", (e) => { if (!e.submitter) e.preventDefault(); });</script></body></html>`;
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/") return { html: home };
    if (url.pathname === "/cleared") return { html: `<!doctype html><html><body><main><h1>Cleared</h1><a href="/" aria-label="Back home">Back home</a></main></body></html>` };
    if (url.pathname === "/results") return { html: `<!doctype html><html><body><main><h1>Results</h1><a href="/" aria-label="Search again">Search again</a><a href="/watch?v=1" aria-label="Play">Play</a></main></body></html>` };
    if (url.pathname === "/watch") return { html: `<!doctype html><html><body><main><h1 id="now">Now playing husn song</h1></main></body></html>` };
    return ytPage(w.yt, url.pathname + url.search);
  });
}
const siteScript = (clear: boolean, o: { clickFirst?: boolean } = {}) => (v: ExplorerView): ExploreAnswer => {
  const row = (role: string, label: string) => v.rows.find((r) => r.role === role && r.label === label);
  const n = (re: RegExp) => v.done.filter((d) => re.test(d)).length;
  if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open the site" };
  if (v.url === "/") {
    const reset = row("link", "Reset"); // the page after a JS search (same address)
    if (reset) return n(/search click/) >= 2 ? { op: "CLICK", target_id: row("link", "Play")!.id, reason: "play it" } : { op: "CLICK", target_id: reset.id, reason: "reset" };
    if (o.clickFirst && n(/search click/) === 0) return { op: "CLICK", target_id: row("button", "Search")!.id, reason: "search click" };
    const box = v.rows.find((r) => r.role === "textbox");
    if (!/type the query/.test(v.done.at(-1) ?? "") && box) return { op: "TYPE", target_id: box.id, value: "session.song", reason: "type the query" };
    const clearBtn = row("button", "Clear");
    if (clear && clearBtn && n(/clear the box/) === 0) return { op: "CLICK", target_id: clearBtn.id, reason: "clear the box" };
    return { op: "CLICK", target_id: row("button", "Search")!.id, reason: "search click" };
  }
  if (v.url === "/cleared") return { op: "CLICK", target_id: row("link", "Back home")!.id, reason: "go back home" };
  if (v.url === "/results") return n(/search click/) >= 2 ? { op: "CLICK", target_id: row("link", "Play")!.id, reason: "play it" } : { op: "CLICK", target_id: row("link", "Search again")!.id, reason: "search again" };
  return { op: "DONE", reason: "plays" };
};
const acts = (w: World) => w.ext.acts.filter((a) => a.op !== "OPEN").map((a) => `${a.op}:${a.label ?? ""}`);

scenario("no-plan-run-still-uses-the-cache", { world: { explorer: { yt: siteScript(false) } } }, async (w) => {
  // Home twice: the second time the model types and the Search click comes from the cache (key: the click right after a TYPE).
  noPlan(w);
  searchSite(w);
  await ytOrder(w, YT);
  const home = calls(w).filter((r) => viewOf(r).url === "/").length;
  assert.equal(home, 3, "model calls on the home page: type, search, type (the second Search click is cached; without a key: 4)");
  assert.deepEqual(acts(w).slice(0, 5), ["TYPE:Search", "CLICK:Search", "CLICK:Search again", "TYPE:Search", "CLICK:Search"], "the TYPE comes before the cached click");
});

scenario("a-cached-submit-never-fires-before-the-type", { world: { explorer: { yt: siteScript(false) } } }, async (w) => {
  noPlan(w);
  searchSite(w);
  await ytOrder(w, YT);
  const a = acts(w);
  const second = a.indexOf("CLICK:Search again") + 1;
  assert.equal(a[second], "TYPE:Search", "on the second visit the first act is the TYPE, never a cached Search click");
});

scenario("a-click-with-no-type-before-it-is-never-stored", { world: { explorer: { yt: siteScript(false, { clickFirst: true }) } } }, async (w) => {
  // Store-time guard: the first Search click came with no TYPE before it. On the next visit the TYPE comes first (a serve-time check would pass),
  // and the model, not the cache, is asked for the click.
  noPlan(w);
  searchSite(w);
  await ytOrder(w, YT);
  assert.deepEqual(acts(w).slice(0, 4), ["CLICK:Search", "CLICK:Search again", "TYPE:Search", "CLICK:Search"]);
  assert.equal(calls(w).filter((r) => viewOf(r).url === "/").length, 3, "click, type, click: no call saved by a cache row stored without a TYPE");
});

scenario("a-search-that-keeps-the-address-is-never-stored", { world: { explorer: { yt: siteScript(false) } } }, async (w) => {
  // A search done in the page (the address stays) is not remembered; the next visit asks the model for the click. Guard row: the loop guard also
  // refuses a repeated click, so this passes without the address check too (defence in depth).
  noPlan(w);
  searchSite(w, { js: true });
  await ytOrder(w, YT);
  assert.equal(calls(w).filter((r) => viewOf(r).url === "/").length >= 5, true, "every step on the home page is a model call");
  assert.equal(acts(w).filter((a) => a === "CLICK:Search").length, 2, "Search was pressed twice, both by the model");
});

scenario("a-clear-button-is-never-served-from-the-cache", { world: { explorer: { yt: siteScript(true) } } }, async (w) => {
  // Two search-flagged buttons (Search, Clear) on one page_sig: the key would be ambiguous, so nothing is cached or served.
  noPlan(w);
  searchSite(w, { clear: true });
  await ytOrder(w, YT);
  const a = acts(w);
  assert.equal(a.filter((x) => x === "CLICK:Clear").length, 1, "Clear was pressed once, by the model, never again from the cache");
  const back = a.indexOf("CLICK:Back home");
  assert.equal(a[back + 1], "TYPE:Search", "the next visit starts with the TYPE");
});

// ── B5 (6)/(3): the box's own form decides, not just the site ──────────────────────────────────────────────

scenario("a-form-action-below-the-template-path-still-goes-direct", { world: { searchTemplates: [{ host: "youtube.test", url: "https://youtube.test/s?k={session.q}" }], ...SONG } }, async (w) => {
  // Amazon's search form posts to /s/ref=nb_sb_noss (the snapshot spells it /s/:id): below the template's /s, so still the site's own search.
  w.browser.serve("youtube.test", ({ url }) => url.pathname === "/"
    ? { html: `<!doctype html><html><body><header><form role="search" action="/s/ref=nb_sb_noss" method="get"><input type="text" name="q" aria-label="Search"><button type="submit">Search</button></form></header><main><h1>Home</h1></main></body></html>` }
    : ytPage(w.yt, url.pathname + url.search));
  await ytOrder(w, YT);
  assert.equal(opens(w).filter((u) => u.includes("/s?k=")).length, 1, "the direct address was opened");
  assert.equal(w.ext.acts.filter((a) => a.op === "TYPE").length, 0, "nothing typed");
});

for (const withPlan of [true, false]) {
  scenario(`a-search-box-of-another-form-on-the-site-is-typed-${withPlan ? "plan" : "no-plan"}`, { invariants: false, world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
    // The page's search form sends to /orders, not to the template's /results (an orders search on the same site): never the direct address.
    if (!withPlan) noPlan(w);
    w.browser.serve("youtube.test", ({ url }) => url.pathname === "/"
      ? { html: `<!doctype html><html><body><header><form role="search" action="/orders" method="get"><input type="text" name="q" aria-label="Search"><button type="submit">Search</button></form></header><main><h1>Home</h1></main></body></html>` }
      : ytPage(w.yt, url.pathname + url.search));
    await ytOrder(w, YT);
    assert.deepEqual(direct(w), [], "no direct address");
    assert.ok(w.ext.acts.some((a) => a.op === "TYPE" && a.label === "Search"), "typed in the box");
  });
}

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
