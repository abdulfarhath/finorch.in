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
import { liteScript, siteScript, viewOf, whatsappScript, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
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

void liteScript; void siteScript; void whatsappScript;
