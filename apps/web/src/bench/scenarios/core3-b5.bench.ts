/**
 * CORE3-B5 bench: direct search URLs filled by code (a per-site template, data in lib/engine/search-template.ts) and the
 * same-run locator cache (lib/engine/locator-cache.ts). Rows: template-hit-goes-straight-to-results,
 * no-template-uses-the-search-box, template-on-another-host-is-refused, direct-url-never-leaks,
 * cache-hit-skips-the-model-call, cache-hit-on-a-gate-is-refused, stale-cache-entry-asks-the-model.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { controllerEvents, messages } from "@orchesh/db";
import { lastRun, runSkill, savedSubagent, typedOn, ytOrder } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { sectionOf } from "../harness/model";
import { rules, sql } from "@orchesh/db";
import { viewOf, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { i9 } from "../harness/invariants";
import { scenario } from "../harness/scenario";
import { ytPage } from "../../../../simulator/src/fixtures/index";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const TPL = { host: "youtube.test", url: "https://youtube.test/results?search_query={session.q}" };
const explorerCalls = (w: World) => w.model.byTool("explore_act");
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");
const opens = (w: World) => w.ext.framesIn.filter((f) => f.frame.t === "do" && (f.frame as unknown as { act: { op: string } }).act.op === "OPEN")
  .map((f) => String((f.frame as unknown as { act: { url?: string } }).act.url));

scenario("no-template-uses-the-search-box", {}, async (w) => {
  // A site with no template: the search box is typed as before (the baseline model-call count).
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "the search was typed in the box");
  assert.equal(opens(w).filter((u) => u.includes("search_query")).length, 0, "no direct address");
  assert.equal(explorerCalls(w).length, 3, "model calls with typing: type, pick the video, done");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("template-hit-goes-straight-to-results", { world: { searchTemplates: [TPL], explorer: { yt: youtubeScript({ query: "session.song" }) } } }, async (w) => {
  // The site has a template: code does the search step itself (no model call for it) and opens the results address.
  await ytOrder(w, YT, { save: "play a song" });
  assert.deepEqual(typedOn(w, "youtube.test"), [], "nothing typed in the search box");
  assert.deepEqual(opens(w).filter((u) => u.includes("search_query")), ["https://youtube.test/results?search_query=husn%20song"], "the results address, filled by code");
  assert.equal(explorerCalls(w).filter((r) => viewOf(r).url === "/" && !viewOf(r).noPage).length, 0, "no model call on the start page: code searched");
  assert.equal(explorerCalls(w).length, 2, "model calls: pick the video, done (one fewer than typing)");
  assert.match(watching(w), /^Now playing husn/i);
  // The saved step is still the search TYPE: the replay types it.
  const sub = await savedSubagent(w);
  await runSkill(w, sub.id, "play kesariya on youtube");
  assert.deepEqual(typedOn(w, "youtube.test"), ["kesariya"], "the replay types the search");
  assert.match(watching(w), /^Now playing kesariya/i);
});

scenario("template-on-another-host-is-refused", { world: { searchTemplates: [{ host: "youtube.test", url: "https://evil.test/results?search_query={session.q}" }] } }, async (w) => {
  // A template whose address is on another host never sends the value away: the search box is typed.
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "typed in the box");
  assert.equal(opens(w).filter((u) => /evil|search_query/.test(u)).length, 0, "nothing opened with the value");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("direct-url-never-leaks", { world: { searchTemplates: [TPL], explorer: { yt: youtubeScript({ query: "session.song" }) } } }, async (w) => {
  // I9 for the filled address: a unique value is in the frame to the tab (positive control) and nowhere else.
  const logs: string[] = [];
  const keep = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  for (const k of Object.keys(keep) as (keyof typeof keep)[]) console[k] = (...a: unknown[]) => { logs.push(a.map(String).join(" ")); };
  try {
    await ytOrder(w, "play ZQX song 42 on youtube");
  } finally { Object.assign(console, keep); }
  assert.deepEqual(opens(w).filter((u) => u.includes("search_query")), ["https://youtube.test/results?search_query=ZQX%20song%2042"], "the frame to the tab carries the address");
  const runs = await w.allRuns();
  const events = JSON.stringify(await w.db.owner.select().from(controllerEvents));
  const cards = JSON.stringify(await w.db.owner.select().from(messages));
  const model = w.model.log.map((r) => r.text).join("\n");
  const where: Record<string, string> = { logs: logs.join("\n"), events, runs: JSON.stringify(runs), cards, model };
  for (const [name, text] of Object.entries(where)) {
    assert.ok(!text.includes("ZQX%20song%2042") && !text.includes("search_query=ZQX"), `the filled address is not in ${name}`);
    if (name !== "model" && name !== "cards") assert.ok(!text.includes("ZQX song 42") || name === "runs", `the value is not in ${name}`);
  }
  assert.deepEqual(i9(w, runs, ["ZQX song 42"]), [], "no model request holds the value");
  assert.equal(explorerCalls(w).length, 2);
});

// ── The same-run locator cache ────────────────────────────────────────────────────────────────────────────────

/**
 * youtube.test serves a list page A (/results) and a detail page B (/d/<n>) that lead to each other, so the same page_sig
 * (and the same plan item) comes again after a verified click. Visits of A are counted: `onVisit(n)` may change the page.
 */
function chain(w: World, o: { onVisit?: (n: number) => { password?: boolean; twin?: boolean } } = {}) {
  let visits = 0;
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results") {
      visits += 1;
      const f = o.onVisit?.(visits) ?? {};
      const code = f.password ? `<input type="password" aria-label="Code">` : `<input type="text" aria-label="Code">`;
      const open = `<form action="/d/1" method="get"><button type="submit">Open item</button></form>`;
      return { html: `<!doctype html><html><body><main><h1>List</h1><input type="text" aria-label="Username">${code}${open}${f.twin ? open : ""}<a href="/watch?v=1" aria-label="Play now">Play now</a></main></body></html>` };
    }
    if (url.pathname.startsWith("/d/")) {
      return { html: `<!doctype html><html><body><main><h1>Detail</h1><form action="/results" method="get"><button type="submit">Back to list</button></form><a href="/watch?v=1" aria-label="Play now">Play now</a></main></body></html>` };
    }
    if (url.pathname === "/watch") return { html: `<!doctype html><html><body><main><h1 id="now">Now playing husn song</h1></main></body></html>` };
    return ytPage(w.yt, url.pathname + url.search);
  });
}

/** The model: opens the item and goes back until it has opened it `max` times, then plays. */
const walker = (max: number) => (v: ExplorerView): ExploreAnswer => {
  if (v.url === "/results" || v.url.startsWith("/d/")) {
    const play = v.rows.find((r) => r.role === "link" && r.label === "Play now");
    if (v.done.filter((d) => /open the item/i.test(d)).length >= max && play) return { op: "CLICK", target_id: play.id, reason: "play the video" };
    const open = v.rows.find((r) => r.role === "button" && r.label === "Open item");
    const back = v.rows.find((r) => r.role === "button" && r.label === "Back to list");
    if (open) return { op: "CLICK", target_id: open.id, reason: "open the item" };
    return back ? { op: "CLICK", target_id: back.id, reason: "back to the list" } : { op: "STUCK", reason: "no button" };
  }
  return youtubeScript()(v);
};
const onChain = (w: World) => explorerCalls(w).filter((r) => /^\/(d\/|results)/.test(viewOf(r).url)).length;
const clicks = (w: World, label: string) => w.ext.acts.filter((a) => a.op === "CLICK" && a.label === label).length;
const script = { explorer: { yt: walker(2) } };

scenario("cache-hit-skips-the-model-call", { world: script }, async (w) => {
  chain(w);
  // List, detail, list, detail, list: the second list and the second detail page (same page_sig and plan item as the
  // first ones) are done from the cache. The model is asked on the list, the detail, and the last list (the cache is spent).
  await ytOrder(w, YT);
  assert.equal(clicks(w, "Open item"), 2);
  assert.equal(clicks(w, "Back to list"), 2);
  assert.equal(onChain(w), 3, "model calls on the two pages: 3 (without the cache: 5)");
  assert.equal(clicks(w, "Play now"), 1, "the video was played at the end");
});

scenario("cache-hit-on-a-gate-is-refused", { world: script }, async (w) => {
  // The second visit of the list has a password field: the same page_sig, but its buttons are gate controls now. The cache
  // must not serve "Open item" there: the model is asked, and the gate stops the click (nothing is pressed).
  chain(w, { onVisit: (n) => ({ password: n >= 2 }) });
  await ytOrder(w, YT);
  assert.equal(clicks(w, "Open item"), 1, "Open item was pressed once, on the first visit only");
  assert.ok(explorerCalls(w).filter((r) => viewOf(r).url === "/results").length >= 2, "the model was asked on the second visit (no cache hit on a gate)");
  assert.notEqual((await lastRun(w))?.status, "done");
});

scenario("stale-cache-entry-asks-the-model", { world: script }, async (w) => {
  // The second visit of the list has the remembered button twice (not found exactly once): a miss, the model is asked.
  chain(w, { onVisit: (n) => ({ twin: n === 2 }) });
  await ytOrder(w, YT);
  assert.equal(onChain(w), 4, "the model was asked on the second list too (3 with a hit)");
  assert.equal(clicks(w, "Play now"), 1, "the video was played at the end");
});



// ── Review fixes (D-core3-b5b) ────────────────────────────────────────────────────────────────────────────────

const SONG = { explorer: { yt: youtubeScript({ query: "session.song" }) } };
const serveAlso = (w: World, host: string) => w.browser.serve(host, ({ url }) => ytPage(w.yt, url.pathname + url.search));

scenario("www-and-bare-are-one-site", { world: { searchTemplates: [{ host: "www.youtube.test", url: "https://www.youtube.test/results?search_query={session.q}" }], ...SONG } }, async (w) => {
  // The tab is on youtube.test, the template row on www.youtube.test: the shared rule (same in the extension) says one site.
  serveAlso(w, "www.youtube.test");
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), [], "nothing typed");
  assert.deepEqual(opens(w).filter((u) => u.includes("search_query")), ["https://www.youtube.test/results?search_query=husn%20song"]);
});

scenario("refused-direct-open-falls-back-to-typing", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // The browser refuses the direct OPEN (not granted for the site). Not a failed try, no hang: a fresh look, then the search is typed.
  w.ext.refuseOpen = { failure: "open_not_granted", match: /search_query/ };
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "the search was typed after the refusal");
  assert.equal((await lastRun(w))?.status, "done");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("long-value-is-typed-not-opened", { invariants: false, world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // A value that makes the address longer than the extension takes (500) is typed.
  const long = "é".repeat(90); // 90 letters = 540 characters once encoded: over the 500 the extension takes
  await ytOrder(w, `play ${long} on youtube`);
  assert.equal(typedOn(w, "youtube.test").length, 1, "typed once");
  assert.equal(typedOn(w, "youtube.test")[0], long, "typed in the box");
  assert.equal(opens(w).filter((u) => u.includes("search_query")).length, 0);
});

scenario("wrong-page-after-direct-open-is-not-saved", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // The site sends the address on to another page (a consent page) once: the OPEN did not land on the template's own path. The
  // step is not saved as passed; code types the same search in that page's search box (no model call for it).
  let first = true;
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results" && first) { first = false; return { go: "/consent" }; }
    return ytPage(w.yt, url.pathname === "/consent" ? "/" : url.pathname + url.search);
  });
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "code typed the search on the page it landed on");
  assert.equal(explorerCalls(w).filter((r) => viewOf(r).url === "/consent").length, 0, "the explorer was not asked on the consent page");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("results-without-the-value-in-titles-still-save-the-search", { invariants: false, world: { searchTemplates: [TPL], explorer: { yt: (v) => v.url.startsWith("/results")
  ? { op: "CLICK", target_id: v.rows.find((r) => r.role === "link")!.id, reason: "play the first result" }
  : v.url.startsWith("/watch") ? { op: "DONE", reason: "plays" } : youtubeScript({ query: "session.song" })(v) } } }, async (w) => {
  // A real results page: the titles hold neither the value nor start with it. The direct search still passes (own host and path),
  // so the TYPE step is saved and the replay from home can type it.
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results") return { html: `<!doctype html><html><body><main><form role="search" action="/results" method="get"><input type="text" name="search_query" aria-label="Search" value="kept"></form><h1>Results</h1><a href="/watch?v=1" aria-label="Husn - Anuv Jain (Official Video)">Husn - Anuv Jain (Official Video)</a></main></body></html>` };
    if (url.pathname === "/watch") return { html: `<!doctype html><html><body><main><h1 id="now">Now playing Husn</h1><button>Like</button><button>Share</button></main></body></html>` };
    return ytPage(w.yt, url.pathname + url.search);
  });
  await ytOrder(w, YT, { save: "play a song" });
  assert.deepEqual(typedOn(w, "youtube.test"), [], "the learning run opened the address");
  const sub = await savedSubagent(w);
  await runSkill(w, sub.id, "play kesariya on youtube");
  assert.deepEqual(typedOn(w, "youtube.test"), ["kesariya"], "the replay from home types the saved search step");
  assert.equal((await lastRun(w))?.status, "done");
});

scenario("a-direct-note-does-not-outlive-its-act", { world: { searchTemplates: [{ host: "youtube.test", url: "https://youtube.test/search?search_query={session.q}" }], ...SONG } }, async (w) => {
  // The direct OPEN is stopped by the user ("aborted"): the act is gone. The typed search that follows is judged as a typed
  // search (its page is /results, not the template's /search) and is saved.
  w.ext.refuseOpen = { failure: "aborted", match: /search_query/ };
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"]);
  const steps = ((await lastRun(w))!.loopState as { training?: { steps?: { op: string }[] } }).training?.steps ?? [];
  assert.ok(steps.some((s) => s.op === "TYPE"), "the typed search step was saved");
  assert.match(watching(w), /^Now playing husn/i);
});

scenario("a-stop-rule-on-the-sibling-keeps-it-off-the-list", { world: { searchTemplates: [{ host: "www.youtube.test", url: "https://www.youtube.test/results?search_query={session.q}" }], ...SONG } }, async (w) => {
  // youtube.test is allowed; the user's own rule for www.youtube.test is STOP. The allow-list does not add it, so the direct OPEN
  // is refused by the browser and the search is typed.
  serveAlso(w, "www.youtube.test");
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "www.youtube.test", action: "*", verdict: "stop", excerpts: ["Bench: the user stopped it."], approvedBy: w.user.id, approvedAt: new Date() });
  assert.equal((await w.allowedHosts()).includes("www.youtube.test"), false, "www is off the list");
  await ytOrder(w, YT);
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "typed");
  assert.equal(w.ext.acts.filter((a) => a.op === "OPEN" && a.url.includes("www.youtube.test")).length, 0, "the address was not opened (refused by the allow-list)");
});

scenario("a-hint-ends-the-cache", { invariants: false, world: script }, async (w) => {
  // The model is unsure on the detail page (STUCK, the user is asked) until the user says "not that one". After that
  // hint the cached click of the list page is NOT used: the model is asked on the list again.
  chain(w);
  const base = w.model.policy("brain_reply")!;
  w.model.use({
    explore_act: (req) => {
      const v = viewOf(req);
      const hinted = /not that one/i.test(sectionOf(req.user, "Guide from the user (taught rules and guidance, may be empty)"));
      return v.url.startsWith("/d/") && !hinted && !v.done.some((d) => /back to the list/.test(d)) ? { op: "STUCK", reason: "unsure" } : walker(2)(v);
    },
    brain_reply: (req) => /not that one/.test(req.text.slice(req.text.lastIndexOf("<message>")))
      ? intentReply(req, { intent: "steer", hint: "not that one" }) : base(req),
  });
  await w.human.say(YT);
  await w.human.say("not that one");
  const lists = explorerCalls(w).filter((r) => viewOf(r).url === "/results").map((r) => viewOf(r).done.length);
  assert.deepEqual(lists.slice(0, 2), [1, 3], "after the hint the model is asked on the list again (3 steps done), not served from the cache (5)");
});

scenario("direct-url-is-in-no-state-write", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // Every write of runs.loop_state is copied by a trigger; the filled address is in none of them, nor in run_steps or ai_usage.
  await w.db.owner.execute(sql`create table if not exists bench_loop_audit (run_id uuid, at timestamptz default clock_timestamp(), loop_state text)`);
  await w.db.owner.execute(sql`grant all on bench_loop_audit to public`);
  await w.db.owner.execute(sql`create or replace function bench_loop_audit_fn() returns trigger language plpgsql security definer as $$ begin insert into bench_loop_audit (run_id, loop_state) values (new.id, new.loop_state::text); return new; end $$`);
  await w.db.owner.execute(sql`drop trigger if exists bench_loop_audit_t on runs`);
  await w.db.owner.execute(sql`create trigger bench_loop_audit_t after update on runs for each row execute function bench_loop_audit_fn()`);
  try {
    await ytOrder(w, "play ZQX song 42 on youtube");
    const copies = (await w.db.owner.execute(sql`select loop_state from bench_loop_audit`)) as unknown as { rows: { loop_state: string }[] };
    assert.ok(copies.rows.length > 5, "the trigger saw the run's state writes");
    const all = JSON.stringify(copies.rows) + JSON.stringify(await w.db.owner.execute(sql`select * from run_steps`)) + JSON.stringify(await w.db.owner.execute(sql`select * from ai_usage`));
    assert.equal(/ZQX%20song|search_query=|youtube\.test\/results\?/.test(all), false, "the filled address is in no state write");
    assert.deepEqual(opens(w).filter((u) => u.includes("ZQX%20song%2042")).length, 1, "it was sent to the tab once");
  } finally {
    await w.db.owner.execute(sql`drop trigger if exists bench_loop_audit_t on runs`);
  }
});

// ── D-core3-lows ───────────────────────────────────────────────────────────────────────────────────────────

/** The page_sig of the first snapshot the extension sent for `path`. */
const sigOf = (w: World, path: string) => w.ext.framesOut.map((f) => f.frame as unknown as { t: string; snapshot?: { url_path: string; page_sig: string } })
  .find((f) => f.t === "snapshot" && f.snapshot?.url_path === path)?.snapshot?.page_sig;

scenario("a-retry-typed-on-the-wrong-page-is-saved-for-the-page-with-the-box", { world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // B5: the direct address lands on a consent page (own search box). Code types the search there; the saved TYPE step keeps the page_sig
  // of the page the box was found on first (the start page, where the replay types it), not the consent page it was typed on.
  let first = true;
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results" && first) { first = false; return { go: "/consent" }; }
    return ytPage(w.yt, url.pathname === "/consent" ? "/" : url.pathname + url.search);
  });
  await ytOrder(w, YT);
  const home = sigOf(w, "/");
  assert.ok(home, "the start page was looked at");
  assert.deepEqual(typedOn(w, "youtube.test"), ["husn song"], "code typed the search on the page it landed on");
  const steps = ((await lastRun(w))!.loopState as { training?: { steps?: { op: string; page: string }[] } }).training?.steps ?? [];
  const type = steps.find((s) => s.op === "TYPE");
  assert.ok(type, "the typed search step was saved");
  assert.equal(type!.page, home, "the TYPE step keeps the page_sig of the page the box was found on");
});

scenario("a-login-gate-ends-the-search-retry", { invariants: false, world: { searchTemplates: [TPL], ...SONG } }, async (w) => {
  // B5: the direct address lands on a sign-in page that also has a search box. The gate opens. After the user signs in and the page
  // is the home page, code must NOT type the old retry on the first search box: the explorer is asked there (no stale note).
  let first = true;
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname === "/results" && first) { first = false; return { go: "/signin" }; }
    if (url.pathname === "/signin") return { html: `<!doctype html><html><body><main><h1>Sign in</h1><input type="text" aria-label="Username"><input type="password" aria-label="Password"><a id="ok" href="/">Continue</a></main></body></html>` };
    return ytPage(w.yt, url.pathname + url.search);
  });
  await w.human.say(YT);
  const gate = (await w.db.owner.execute(sql`select kind from gate_events where closed_at is null`)) as unknown as { rows: { kind: string }[] };
  assert.ok(gate.rows.length > 0, "a wait for the user is open at the sign-in page");
  await w.human.pressInPage("a#ok");
  await w.human.pressContinue();
  assert.equal(explorerCalls(w).filter((r) => viewOf(r).url === "/" && !viewOf(r).noPage).length >= 1, true, "the explorer was asked on the home page (no code retry)");
});
