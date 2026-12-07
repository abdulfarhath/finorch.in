/**
 * CORE3-B2 bench: the explorer is a SMALL model by default, escalates to the LARGE one only when code says so (a retry
 * rung, a STUCK, a new page type, a failed schema), keeps ONE growing conversation per run (cached history) and sends
 * the page change, not the whole table, after an act on the same page.
 * Rows: yt-happy-path-small, stuck-escalates-large, new-page-type-escalates-once, schema-failure-escalates-large,
 * act-on-same-page-sends-a-diff, run-stats-from-ai-usage.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { aiModels, aiUsage, putRunValue, transition } from "@orchesh/db";
import { APIError, weightedTokens, setModelTransport } from "@orchesh/ai-proxy";
import type { Snapshot } from "@orchesh/snapshot";
import * as ex from "@/lib/engine/explorer";
import { runAiStats, DIFF_MARK } from "@/lib/engine/explorer";
import { lastRun, ytOrder, waOrder } from "../harness/flows";
import { liteScript, siteScript, whatsappScript, youtubeScript } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const WA = "message chinnu saying hi on whatsapp";
const SMALL = "bench-small";
const LARGE = "bench-large";
const calls = (w: World) => w.model.byTool("explore_act");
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
  assert.equal(c[i + 1]!.msgs.length, 1, "a large call is a fresh request: it never carries (or re-writes) the small model's history");
  assert.match(watching(w), /^Now playing/);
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

scenario("act-on-same-page-sends-a-diff", {}, async (w) => {
  // A long page (30 shelves). After an act on the same page the next request carries the change, not the table again.
  const run = await aRun(w);
  const page = snapOf("sigA", "/", 30);
  const typed = { ...page, els: page.els.map((e) => (e.id === 0 ? { ...e, state: "filled" as const } : e)) };
  w.model.use({ explore_act: () => act("go on") });
  await direct(w, run.id, run.sessionId, page);
  await direct(w, run.id, run.sessionId, typed, { done: ["type the search"], before: page });
  const [one, two] = calls(w).slice(-2);
  const first = one!.msgs.at(-1)!;
  const second = two!.msgs.at(-1)!;
  assert.match(first, /Shelf 29/, "the first request has the full table");
  assert.ok(second.includes(DIFF_MARK), "the second request says it is a page change");
  assert.doesNotMatch(second, /Shelf 29/, "the unchanged rows are not sent again");
  assert.ok(second.length < first.length / 2, `the change is much smaller than the table (${second.length} vs ${first.length})`);
  assert.ok(two!.msgs.length > 1, "the request is the same growing conversation");
  assert.equal(two!.msgs[0], one!.msgs[0], "the first message is unchanged (the cached prefix)");
});

scenario("dialog-on-the-page-sends-the-whole-table", {}, async (w) => {
  const run = await aRun(w);
  const page = snapOf("sigA", "/", 30);
  w.model.use({ explore_act: () => act("go on") });
  await direct(w, run.id, run.sessionId, page);
  await direct(w, run.id, run.sessionId, snapOf("sigA", "/", 30, { layer: true }), { done: ["go on"], before: page });
  const second = calls(w).at(-1)!.msgs.at(-1)!;
  assert.ok(!second.includes(DIFF_MARK), "a page with an open dialog is not sent as a change");
  assert.match(second, /open dialog \/ new elements/);
});

scenario("run-stats-from-ai-usage", {}, async (w) => {
  await waOrder(w, WA);
  const run = (await lastRun(w))!;
  const st = await w.as(() => runAiStats(w.db.owner as never, run.id));
  assert.equal(st.calls, calls(w).length, "one ai_usage row per explorer call");
  assert.equal(st.calls, st.smallCalls + st.largeCalls);
  assert.ok(st.smallCalls >= 1);
  assert.ok(st.weighted > 0);
  assert.ok(st.cacheReadShare > 0 && st.cacheReadShare < 1, `the history is read from the cache (${st.cacheReadShare})`);
});

// ── CORE3 B2b: review fixes ──────────────────────────────────────────────────────────────────────────────────────

/** A made-up page: `n` rows (a heading and a link each), a search box, optionally an open dialog. */
const snapOf = (sig: string, path: string, n: number, o: { layer?: boolean } = {}): Snapshot => ({
  page_sig: sig, url_path: path, text_hashes: [],
  els: [
    { id: 0, role: "textbox", label: "Search", state: "empty" },
    { id: 1, role: "textbox", label: "Filter", state: "empty" },
    ...Array.from({ length: n }, (_, i) => ([
      { id: 2 + i * 2, role: "heading" as const, label: `Shelf ${i}` },
      { id: 3 + i * 2, role: "link" as const, label: `Recommended clip number ${i} with a long title` },
    ])).flat(),
    ...(o.layer ? [{ id: 2 + n * 2, role: "button" as const, label: "Close the notice", layer: true as const }] : []),
  ],
});
const act = (reason: string, op = "CLICK") => ({ acts: [{ op, target_id: 0, reason }] });

/** One explorer call straight on the engine (no chat): the caller's inputs are the test's. */
async function direct(w: World, runId: string, sessionId: string, snap: Snapshot, o: { done?: string[]; full?: boolean; lastError?: string; before?: Snapshot } = {}) {
  return ex.explore(w.db.owner as never, {
    runId, userId: w.user.id, sessionId, goal: "find the clip", done: o.done ?? [], snap, ...(o.full ? { full: true } : {}),
    ...(o.lastError ? { lastError: o.lastError } : {}), ...(o.before ? { before: o.before } : {}),
  });
}
async function aRun(w: World) {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  ex.forgetRun(run.id);
  ex.reviveRun(run.id); // D-core3-lows: the bench explores on a finished run as if it lived
  return { id: run.id, sessionId: run.sessionId! };
}
const lastModel = (w: World) => calls(w).at(-1)!.model;

scenario("late-value-never-raw-in-history", {}, async (w) => {
  // A value that becomes known in the middle of the run (order_values) must not stay raw in the chat next to its tag.
  await waOrder(w, WA);
  const at = w.model.byTool("order_values").at(-1)?.at ?? 0;
  const later = calls(w).filter((r) => r.at > at);
  assert.ok(later.length >= 2, "the run asked the explorer after the value was known");
  for (const r of later) {
    const blocks = r.msgs.flatMap((m) => [...m.matchAll(/<page>[\s\S]*?<\/page>/g)].map((x) => x[0]));
    // the table the model reads now (the last full table and the changes after it) may show row labels (owner decision 7 Dec)
    let from = blocks.length - 1;
    while (from > 0 && /^<page>\s*page change/.test(blocks[from]!)) from--;
    assert.doesNotMatch(blocks.slice(0, from).join("\n"), /"chinnu"/i, `request #${r.n}: an older table still shows the value`);
  }
});

scenario("late-value-on-a-long-page-restarts-the-chat-fully-masked", {}, async (w) => {
  // The chat of a long page holds the page table as sent. A value that becomes known later (an ASK answer) must not stay
  // raw next to its tag: the chat starts again from a fully masked first message.
  const run = await aRun(w);
  const raw = "Secret Title Alpha";
  const page = snapOf("sigA", "/", 30);
  page.els.push({ id: 100, role: "link", label: raw });
  w.model.use({ explore_act: () => act("go on") });
  await direct(w, run.id, run.sessionId, page);
  assert.match(calls(w).at(-1)!.text, new RegExp(raw), "before the value is known the row shows its title");
  await putRunValue(w.db.owner as never, { userId: w.user.id, runId: run.id, name: "session.pick_item", value: raw, source: "order" });
  await direct(w, run.id, run.sessionId, page, { done: ["go on"], before: page });
  const second = calls(w).at(-1)!;
  assert.doesNotMatch(second.text, new RegExp(raw), "the request holds the title nowhere: the chat started again");
  assert.match(second.text, /\[session\.pick_item\]/, "the row shows the tag");
});

scenario("stuck-then-plain-call-is-large", {}, async (w) => {
  // The caller passes no `full` and no `lastError`: the STUCK itself must send the next call to the large model.
  const run = await aRun(w);
  const a = snapOf("sigA", "/a", 30);
  let n = 0;
  w.model.use({ explore_act: () => (++n === 1 ? { acts: [{ op: "STUCK", reason: "nothing fits" }] } : act("pick one")) });
  await direct(w, run.id, run.sessionId, a);
  assert.equal(lastModel(w), SMALL);
  await direct(w, run.id, run.sessionId, a, { before: a, done: ["a step"] });
  assert.equal(lastModel(w), LARGE, "the call after a STUCK is the large model");
  assert.equal(calls(w).at(-1)!.msgs.length, 1, "a large call is a fresh request even on a long page with a chat");
  await direct(w, run.id, run.sessionId, a, { before: a, done: ["a step", "b step"] });
  assert.equal(lastModel(w), SMALL, "and the one after that is small again");
});

scenario("both-tries-fail-next-call-is-large", {}, async (w) => {
  // Both answers of one call() fail their schema: the call throws; the NEXT explorer call starts on the large model.
  const run = await aRun(w);
  const a = snapOf("sigA", "/a", 5);
  let n = 0;
  w.model.use({ explore_act: () => (++n <= 2 ? { acts: "not a list" } : act("pick one")) });
  await assert.rejects(direct(w, run.id, run.sessionId, a), (e: Error) => /invalid_output|schema/i.test(`${(e as { code?: string }).code} ${e.message}`));
  const before = calls(w).length;
  await direct(w, run.id, run.sessionId, a);
  assert.equal(calls(w)[before]!.model, LARGE, "the call after a failed call is the large model");
});

scenario("new-page-type-escalates-once", {}, async (w) => {
  // The same address, another structure (an open dialog): a new page type. Asked once to the large model; the next
  // answer on that page is small again. A chat switch (only the sig changes, no dialog) is not one.
  const run = await aRun(w);
  const a = snapOf("sigA", "/", 5);
  const plain = snapOf("sigB", "/", 5);
  const dialog = snapOf("sigC", "/", 5, { layer: true });
  w.model.use({ explore_act: () => act("go on") });
  await direct(w, run.id, run.sessionId, a);
  assert.equal(lastModel(w), SMALL, "the first page is small");
  await direct(w, run.id, run.sessionId, plain, { before: a });
  assert.equal(lastModel(w), SMALL, "only the sig changed (a chat switch): not a new page type");
  await direct(w, run.id, run.sessionId, dialog, { before: plain });
  assert.equal(lastModel(w), LARGE, "a new page type with an open dialog is the large model");
  await direct(w, run.id, run.sessionId, dialog, { before: dialog });
  assert.equal(lastModel(w), SMALL, "the next answer on that page is small again");
});

scenario("chat-switch-and-small-pages-stay-small-and-stateless", {}, async (w) => {
  await waOrder(w, WA);
  const c = calls(w);
  assert.deepEqual(c.map((r) => r.model), c.map(() => SMALL), "WhatsApp (one address, many sigs) is small all the way");
  assert.ok(c.every((r) => r.msgs.length === 1), "a small page is a plain request: a chat on it would only add the 1.25x write");
});

/** Weighted tokens of the explorer calls of the newest run (ai_usage rows are shared by the scenarios of one file). */
const weighted = async (w: World) => {
  const run = (await lastRun(w))!;
  return (await w.db.owner.select().from(aiUsage)).filter((r) => r.purpose === "explore" && r.runId === run.id).reduce((n, r) => n + weightedTokens(r), 0);
};

scenario("cost-not-worse-than-before", {}, async (w) => {
  // The weighted tokens of a run against the numbers of the stateless prompt before B2 (same fake-cache simulation).
  await ytOrder(w, YT);
  const wt = await weighted(w);
  assert.ok(wt <= 2933, `YouTube play ${wt} <= 2933`);
});
scenario("cost-not-worse-than-before-whatsapp", {}, async (w) => {
  await waOrder(w, WA);
  const wt = await weighted(w);
  assert.ok(wt <= 3990, `WhatsApp ${wt} <= 3990`);
});
scenario("cost-not-worse-than-before-long-page", { world: { yt: { crowd: 20, enterIgnored: true } } }, async (w) => {
  await ytOrder(w, YT);
  const wt = await weighted(w);
  assert.ok(wt <= 3982, `long YouTube page ${wt} <= 3982`);
});

scenario("speed-estimate-per-run", {}, async (w) => {
  await ytOrder(w, YT);
  const run = (await lastRun(w))!;
  const st = await w.as(() => runAiStats(w.db.owner as never, run.id));
  assert.equal(st.estSeconds, Math.round((st.smallCalls * ex.LATENCY_S.small + st.largeCalls * ex.LATENCY_S.large) * 10) / 10);
});

scenario("cached-prefix-is-the-same-for-both-tiers", {}, async (w) => {
  const run = await aRun(w);
  w.model.use({ explore_act: () => act("go on") });
  await direct(w, run.id, run.sessionId, snapOf("sigA", "/a", 5));
  await direct(w, run.id, run.sessionId, snapOf("sigA", "/a", 5), { full: true });
  const [s, l] = calls(w).slice(-2);
  assert.equal(s!.model, SMALL);
  assert.equal(l!.model, LARGE);
  assert.equal(s!.system, l!.system, "the system prompt is byte-identical across tiers");
  assert.equal(JSON.stringify(s!.toolSchema), JSON.stringify(l!.toolSchema), "the tool is byte-identical across tiers");
});

scenario("big-page-chat-is-dropped-when-the-answer-was-thrown-away", {}, async (w) => {
  // An answer the caller did not use (no step saved: a pause, the repeat guard) is not kept in the history.
  const run = await aRun(w);
  const big = snapOf("sigA", "/a", 30);
  let n = 0;
  w.model.use({ explore_act: () => act(`UNIQUE-ANSWER-${++n}`) });
  await direct(w, run.id, run.sessionId, big, { done: [] });
  await direct(w, run.id, run.sessionId, big, { done: [], before: big });
  const second = calls(w).at(-1)!;
  assert.ok(second.msgs.length >= 1);
  assert.doesNotMatch(second.text, /UNIQUE-ANSWER-1/, "the unused first answer is not in the second request");
  await direct(w, run.id, run.sessionId, big, { done: ["go on"], before: big });
  const third = calls(w).at(-1)!;
  assert.match(third.text, /UNIQUE-ANSWER-2/, "an answer whose step was saved stays in the history");
});

scenario("conversation-memory-is-masked-lru-and-cleared-at-run-end", {}, async (w) => {
  const run = await aRun(w);
  const big = snapOf("sigA", "/a", 30);
  w.model.use({ explore_act: () => act("play video 482190635712") });
  await direct(w, run.id, run.sessionId, big);
  const kept = JSON.stringify(ex.peekConv(run.id));
  assert.doesNotMatch(kept, /482190635712/, "the stored messages are the masked ones");
  assert.match(kept, /\[number\]/);
  // many goals of one run: only a few are kept (the least recently used goes first)
  for (let i = 0; i < ex.MAX_GOALS_PER_RUN + 3; i++) {
    await ex.explore(w.db.owner as never, { runId: run.id, userId: w.user.id, sessionId: run.sessionId, goal: `goal number ${i}`, done: [], snap: big });
  }
  assert.ok(ex.openConvs(run.id) <= ex.MAX_GOALS_PER_RUN, "goals per run are limited");
  ex.forgetRun(run.id);
  assert.equal(ex.openConvs(run.id), 0);
});

scenario("run-end-clears-the-conversation", { invariants: false }, async (w) => {
  // A run that is waiting (the user has not pressed Send) keeps its chat; when it ends (stopped) the chat is dropped.
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  w.model.use({ explore_act: () => act("go on") });
  // D-core3-lows (L-a): an own address, so the real page the run met at "/" is not compared with this synthetic one (that would be a new page type: a large call, no chat).
  await direct(w, run.id, run.sessionId!, snapOf("sigA", "/b2-chat", 30));
  assert.equal(ex.openConvs(run.id), 1, "the long page keeps a chat while the run lives");
  await transition(w.db.owner as never, run.id, "stopped" as never);
  assert.equal(ex.openConvs(run.id), 0, "no conversation is kept for an ended run");
});

scenario("effort-rejection-is-per-model", { invariants: false }, async (w) => {
  const run = await aRun(w);
  const big = snapOf("sigA", "/a", 5);
  const seen: { model: string; effort: boolean }[] = [];
  w.model.use({ explore_act: () => act("go on") });
  setModelTransport(async ({ params }) => {
    const effort = !!(params as { output_config?: unknown }).output_config;
    seen.push({ model: params.model, effort });
    if (params.model === SMALL && effort) throw new APIError(400, { error: { message: "output_config effort is not supported" } }, "output_config effort is not supported", new Headers());
    return { id: "m", type: "message", role: "assistant", model: params.model, container: null, stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "t1", name: "explore_act", input: act("go on") }],
      usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: null, service_tier: null } } as never;
  });
  try {
    await direct(w, run.id, run.sessionId, big);
    await direct(w, run.id, run.sessionId, big, { full: true });
  } finally { w.model.install(); }
  const large = seen.filter((x) => x.model === LARGE);
  assert.ok(large.length >= 1 && large.every((x) => x.effort), "the large model still gets the effort option after the small one refused it");
});

scenario("owner-model-choice-in-settings-still-works", {}, async (w) => {
  // ai_models row for `explore` = the owner's large choice; the small tier keeps its default.
  await w.db.owner.insert(aiModels).values({ purpose: "explore", modelId: "owner-large-choice" });
  const run = await aRun(w);
  w.model.use({ explore_act: () => act("go on") });
  const a = snapOf("sigA", "/a", 5);
  await direct(w, run.id, run.sessionId, a);
  assert.equal(lastModel(w), SMALL, "the small tier uses the small default");
  await direct(w, run.id, run.sessionId, a, { full: true });
  assert.equal(lastModel(w), "owner-large-choice", "the large tier uses the owner's choice");
});
