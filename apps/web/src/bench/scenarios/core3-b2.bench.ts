/**
 * CORE3-B2 bench: the explorer is a SMALL model by default, escalates to the LARGE one only when code says so (a retry
 * rung, a STUCK, a new page type, a failed schema), keeps ONE growing conversation per run (cached history) and sends
 * the page change, not the whole table, after an act on the same page.
 * Rows: yt-happy-path-small, stuck-escalates-large, new-page-type-escalates-once, schema-failure-escalates-large,
 * act-on-same-page-sends-a-diff, run-stats-from-ai-usage.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { aiUsage } from "@orchesh/db";
import { runAiStats, DIFF_MARK } from "@/lib/engine/explorer";
import { lastRun, ytOrder, waOrder } from "../harness/flows";
import { liteScript, pageOf, siteScript, viewOf, whatsappScript, youtubeScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const WA = "message chinnu saying hi on whatsapp";
const SMALL = "bench-small";
const LARGE = "bench-large";
const calls = (w: World) => w.model.byTool("explore_act");
const sigOf = (msgs: string[]) => /page_sig: (\S+)\s+url_path: (\S+)/.exec(pageOf(msgs))?.slice(1) as [string, string] | undefined;
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");
const base = () => siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });

scenario("yt-happy-path-small", {}, async (w) => {
  await ytOrder(w, YT);
  const c = calls(w);
  assert.ok(c.length >= 1 && c.length <= 4, `at most 4 model calls on the happy path (${c.length})`);
  assert.deepEqual(c.map((r) => r.model), c.map(() => SMALL), "every explorer call is the small model");
  assert.match(watching(w), /^Now playing/);
  const rows = (await w.db.owner.select().from(aiUsage)).filter((r) => r.purpose === "explore");
  assert.ok(rows.every((r) => r.model === SMALL), "the ai_usage rows name the small model");
});

scenario("stuck-escalates-large", {
  world: { explorer: { yt: (v) => (v.url.startsWith("/results") && !/FIRST visible/.test(v.lastError) ? { op: "STUCK", reason: "two results fit equally" } : youtubeScript({ clickFirstResult: true })(v)) } },
}, async (w) => {
  await ytOrder(w, YT);
  const c = calls(w);
  const i = c.findIndex((r) => (r.answer as { op?: string })?.op === "STUCK");
  assert.ok(i >= 0, "the model said STUCK");
  assert.equal(c[i]!.model, SMALL, "the STUCK came from the small model");
  assert.equal(c[i + 1]!.model, LARGE, "the re-ask after STUCK is the large model");
  assert.match(watching(w), /^Now playing/);
});

scenario("new-page-type-escalates-once", {}, async (w) => {
  // WhatsApp keeps one address and changes its page type (search results, an open chat, the sent message): each new
  // page type is asked ONCE to the large model; a page type the run already knows is small again.
  await waOrder(w, WA);
  const seen = new Map<string, Set<string>>();
  const out: { sig: string; model: string; fresh: boolean }[] = [];
  for (const r of calls(w)) {
    const [sig, path] = sigOf(r.msgs)!;
    const known = seen.get(path);
    const fresh = !!known && !known.has(sig);
    seen.set(path, (known ?? new Set()).add(sig));
    out.push({ sig, model: r.model, fresh });
  }
  const fresh = out.filter((o) => o.fresh);
  assert.ok(fresh.length >= 1, "the run met a new page type");
  assert.ok(fresh.every((o) => o.model === LARGE), "a new page type is the large model");
  // Back on a page type the run knows (and no failure): the next answer is small again.
  const back = out.filter((o, i) => !o.fresh && i > 0 && out.slice(0, i).some((p) => p.sig === o.sig));
  assert.ok(back.length >= 1, "the run came back to a known page type");
  assert.ok(back.every((o) => o.model === SMALL), "a known page type is small again");
  assert.equal(out[0]!.model, SMALL, "the first page is small");
});

scenario("schema-failure-escalates-large", {}, async (w) => {
  const ok = base();
  let n = 0;
  w.model.use({ explore_act: (req) => (++n === 1 ? { acts: "not a list" } : ok(req)) });
  await ytOrder(w, YT);
  const c = calls(w);
  assert.equal(c[0]!.model, SMALL, "the first try is the small model");
  assert.equal(c[1]!.model, LARGE, "the fix retry after a failed schema is the large model");
  assert.match(watching(w), /^Now playing/);
});

scenario("act-on-same-page-sends-a-diff", { world: { yt: { crowd: 20, enterIgnored: true } } }, async (w) => {
  // The start page is long (20 shelves). TYPE changes only the search box; the Search click then comes from a request
  // that carries the change, not the whole table again.
  await ytOrder(w, YT);
  const c = calls(w).filter((r) => viewOf(r).url === "/");
  assert.ok(c.length >= 2, "two model calls on the start page");
  const first = c[0]!.msgs.at(-1)!;
  assert.match(first, /Shelf 19/, "the first request has the full table");
  const second = c[1]!.msgs.at(-1)!;
  assert.ok(second.includes(DIFF_MARK), "the second request says it is a page change");
  assert.doesNotMatch(second, /Shelf 19/, "the unchanged rows are not sent again");
  assert.ok(second.length < first.length / 2, `the change is much smaller than the table (${second.length} vs ${first.length})`);
  assert.ok(c[1]!.msgs.length > 1, "the request is the same growing conversation");
  assert.ok(c[1]!.msgs[0] === c[0]!.msgs[0], "the first message is unchanged (the cached prefix)");
  assert.match(watching(w), /^Now playing/, "the run still reached the video from ids it had in the table");
});

scenario("run-stats-from-ai-usage", {}, async (w) => {
  await waOrder(w, WA);
  const run = (await lastRun(w))!;
  const st = await w.as(() => runAiStats(w.db.owner as never, run.id));
  assert.equal(st.calls, calls(w).length, "one ai_usage row per explorer call");
  assert.equal(st.calls, st.smallCalls + st.largeCalls);
  assert.ok(st.largeCalls >= 1 && st.smallCalls >= 1);
  assert.ok(st.weighted > 0);
  assert.ok(st.cacheReadShare > 0 && st.cacheReadShare < 1, `the history is read from the cache (${st.cacheReadShare})`);
});
