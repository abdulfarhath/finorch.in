/**
 * Replay-lists bench (incident run 01a25e5b: the saved "Play song on YouTube" skill failed on "Open the first search
 * result" with a new song). The class: a saved step that clicks an item of a result list that depends on the order's
 * value (a video, a product, a GST / MCA search row). Rows:
 *   replay:new-value-different-titles-plays-first-result  titles differ in case and wording from the query, per query
 *   replay:list-row-nth-on-table                          a registry-style results TABLE (GST / MCA search)
 *   learn:case-insensitive-template                       a lowercase value inside an UPPERCASE title is a {param}
 *   heal:wait-looks-again                                 a self-heal WAIT waits for the page, then looks again
 *   heal:fallback-explores-step-before-handoff            heal turns used up: the explorer tries the one step first
 *   heal:success-saves-new-version                        a healed list step is the next signed version (fast replay)
 *   cards:one-progress-card-per-replay                    one run_progress card per run, never two
 *   cards:progress-not-ahead-of-ask                       the live progress card is never above a later ask of its run
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveAndSign, loadVerifiedSkill, withUser, writeSkillVersion } from "@orchesh/db";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { q } from "../harness/checks";
import { lastRun, runSkill, savedSubagent, ytOrder } from "../harness/flows";
import { viewOf, youtubeScript, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

/** Result titles of the replay's song: none holds the word "kesariya" (real result lists often do not). */
const KESARIYA = ["Brahmastra Love Anthem | Arijit", "Arijit Singh Hits Jukebox", "Romantic Mashup 2024"];
const ZENITH = ["ZENTH INFRA LIMITED", "Zenith-Line Logistics LLP", "Old Zenith Mills (struck off)"];
const explores = (w: World) => w.model.byTool("explore_act");
const watching = (w: World) => String(w.probe(w.ext.tab)?.watching ?? "");
const isHeal = (v: ExplorerView) => /^Saved skill/.test(v.goal);
/** The first result on the page (lowest id: the table lists new rows first, not in page order). */
const firstLink = (v: ExplorerView): ExploreAnswer => {
  const l = v.rows.filter((r) => r.role === "link").sort((a, b) => a.id - b.id)[0];
  return l ? { op: "CLICK", target_id: l.id, reason: "open the first search result" } : { op: "STUCK", reason: "no result" };
};
/** Learns with the first result of the list (no ad while learning), like the owner's "play X" run. */
const learnFirst = (v: ExplorerView): ExploreAnswer => (v.url.startsWith("/results") ? firstLink(v) : youtubeScript()(v));

async function versions(w: World, subagentId: string) {
  return (await q<{ n: number }>(w, `select count(*)::int as n from skills where subagent_id = '${subagentId}'`))[0]!.n;
}

async function latestRecipe(w: World, subagentId: string): Promise<Recipe> {
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${subagentId}' order by version desc limit 1`);
  return withUser(appDb(), w.user.id, async (tx) => (await loadVerifiedSkill(tx, k!.id)).recipe as Recipe);
}

/**
 * The literal title an old (pre-fix) skill saved. The incident's v1 saved the learned video's title, which held the old
 * order's song; here it holds no value, so I9 stays on (that leak of old skills is noted in docs/review/replay-lists.md).
 */
const OLD_TITLE = "Old Result Title | Full Song (Official Video)";
const openStep = (r: Recipe) => r.steps.find((s) => s.op === "CLICK" && s.target?.role === "link")!;

/**
 * The skill as it was saved before this fix (the incident's v1): the open step's target is the learned video's literal
 * title, with no list position. Written and signed as the next version (the old one stays).
 */
async function oldStyle(w: World, subagentId: string, title: string): Promise<void> {
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${subagentId}' order by version desc limit 1`);
  await withUser(appDb(), w.user.id, async (tx) => {
    const live = await loadVerifiedSkill(tx, k!.id);
    const r = live.recipe as Recipe;
    const steps = r.steps.map((s): RecipeStep => {
      if (s !== openStep(r)) return s;
      const { list: _l, ...target } = s.target as NonNullable<RecipeStep["target"]> & { list?: unknown };
      return { ...s, kind: "click", target: { ...target, label: [title], name: title }, selectors: [[`aria/${title}`], [`text/${title}`]], post: { kind: "click", ...(s.post?.page ? { page: s.post.page } : {}) } };
    });
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": { ...r, steps }, "fieldmap.json": live.fieldmap, "gates.json": live.gates } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  });
}

const handOffs = async (w: World, runId: string) =>
  (await q<{ n: number }>(w, `select count(*)::int as n from messages where card->>'t' = 'your_turn' and card->'data'->>'runId' = '${runId}'`))[0]!.n;

scenario("replay:new-value-different-titles-plays-first-result", { world: { yt: { varied: true, titles: { kesariya: KESARIYA } }, explorer: { yt: learnFirst } } }, async (w) => {
  // Learned with a lowercase value ("husn song") whose result title is in CAPITALS ("HUSN SONG | Full Song (Official Video)").
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  assert.match(watching(w), /^Now playing HUSN SONG \| Full Song/);
  const sub = await savedSubagent(w);
  // The replay's song: no title holds it, and two ads sit on top of the list.
  (w.yt.opts as { sponsored: boolean }).sponsored = true;
  const before = explores(w).length;
  const run = await runSkill(w, sub.id, "play kesariya on youtube");
  assert.equal(run?.status, "done", `the replay finished: ${run?.status}`);
  assert.equal(await handOffs(w, run!.id), 0, "no step was handed to the owner");
  assert.equal(watching(w), `Now playing ${KESARIYA[0]}`, "the first real result plays (never an ad)");
  assert.equal(explores(w).length - before, 0, "the list step needed no model call (the saved list position found it)");
});

scenario("replay:list-row-nth-on-table", { world: { yt: { table: true, titles: { "acme traders": ["ACME TRADERS PRIVATE LIMITED", "Acme Traders & Sons LLP"], zenith: ZENITH } }, explorer: { yt: learnFirst } } }, async (w) => {
  // A registry search (GST / MCA): the hit is a row of a table; learned on the first row's name link.
  await ytOrder(w, "play acme traders on youtube", { save: "open the first hit" });
  assert.equal(watching(w), "Now playing ACME TRADERS PRIVATE LIMITED");
  const sub = await savedSubagent(w);
  (w.yt.opts as { sponsored: boolean }).sponsored = true; // promo rows of their own shape on top of the table
  const before = explores(w).length;
  const run = await runSkill(w, sub.id, "play zenith on youtube");
  assert.equal(run?.status, "done", `the replay finished: ${run?.status}`);
  assert.equal(await handOffs(w, run!.id), 0, "no step was handed to the owner");
  assert.equal(watching(w), `Now playing ${ZENITH[0]}`, "the first row of the new search opened");
  assert.equal(explores(w).length - before, 0, "no model call: the row position found it");
});

scenario("learn:case-insensitive-template", { world: { yt: { varied: true }, explorer: { yt: learnFirst } } }, async (w) => {
  // The title holds the value in another case: the saved name is a template, never the old order's title.
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  const r = await latestRecipe(w, sub.id);
  const t = openStep(r).target!;
  assert.match(t.name ?? "", /^\{(search_query|song)\} \| Full Song \(Official Video\)$/, `the saved name: ${JSON.stringify(t)}`);
  assert.doesNotMatch(JSON.stringify(r), /husn/i, "no word of the old order's value in the recipe");
  assert.ok((t as { list?: unknown }).list, `the step keeps its list position as the fallback: ${JSON.stringify(t)}`);
});

scenario("heal:wait-looks-again", { world: { yt: { varied: true, titles: { kesariya: KESARIYA } }, explorer: { yt: learnFirst } } }, async (w) => {
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  await oldStyle(w, sub.id, OLD_TITLE);
  // The self-heal first says the results are still loading (WAIT), then picks the first result on its second look.
  let waits = 0;
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (isHeal(v) && v.url.startsWith("/results") && waits === 0) { waits++; return { op: "WAIT", reason: "wait for results load" }; }
    return v.url.startsWith("/results") ? firstLink(v) : learnFirst(v);
  } });
  const run = await runSkill(w, sub.id, "play kesariya on youtube");
  assert.equal(waits, 1, "the self-heal answered WAIT once");
  assert.equal(explores(w).filter((r) => /another way/i.test(viewOf(r).goal)).length, 0, "the heal itself looked again: no fallback was needed");
  assert.equal(run?.status, "done", `WAIT is not BLOCKED: the heal looked again (${run?.status})`);
  assert.equal(await handOffs(w, run!.id), 0, "no hand-off");
  assert.equal(watching(w), `Now playing ${KESARIYA[0]}`);
});

scenario("heal:fallback-explores-step-before-handoff", { world: { yt: { varied: true, titles: { kesariya: KESARIYA } }, explorer: { yt: learnFirst } } }, async (w) => {
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  await oldStyle(w, sub.id, OLD_TITLE);
  // The self-heal gives up (STUCK). Before the owner gets the step, the explorer tries this one step on its own.
  let fallback = 0;
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (/another way/i.test(v.goal)) { fallback++; return firstLink(v); }
    if (isHeal(v)) return { op: "STUCK", reason: "the saved video is not in the list" };
    return learnFirst(v);
  } });
  const run = await runSkill(w, sub.id, "play kesariya on youtube");
  assert.ok(fallback >= 1, "the explorer tried the step before the hand-off");
  assert.equal(run?.status, "done", `the run finished: ${run?.status}`);
  assert.equal(await handOffs(w, run!.id), 0, "no hand-off");
  assert.equal(watching(w), `Now playing ${KESARIYA[0]}`);
});

scenario("heal:success-saves-new-version", { world: { yt: { varied: true, titles: { kesariya: KESARIYA, "tum hi ho": ["Aashiqui 2 Full Album", "Arijit Live in Concert"] } }, explorer: { yt: learnFirst } } }, async (w) => {
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  await oldStyle(w, sub.id, OLD_TITLE);
  const v0 = await versions(w, sub.id);
  w.model.use({ explore_act: (req) => { const v = viewOf(req); return v.url.startsWith("/results") ? firstLink(v) : learnFirst(v); } });
  const first = await runSkill(w, sub.id, "play kesariya on youtube");
  assert.equal(first?.status, "done");
  assert.equal(await versions(w, sub.id), v0 + 1, "the healed step is the next version (the old one stays)");
  const t = openStep(await latestRecipe(w, sub.id)).target as { list?: unknown; name?: string };
  assert.ok(t.list, `the new version keeps the list position: ${JSON.stringify(t)}`);
  assert.doesNotMatch(JSON.stringify(t), /brahmastra|husn/i, "no result title of either order is saved");
  // The next replay plays the first result with no model call.
  const before = explores(w).length;
  const next = await runSkill(w, sub.id, "play tum hi ho on youtube");
  assert.equal(next?.status, "done");
  assert.equal(watching(w), "Now playing Aashiqui 2 Full Album");
  assert.equal(explores(w).length - before, 0, "fast: no heal on the next replay");
});

const progressCards = async (w: World, runId: string) =>
  (await q<{ n: number }>(w, `select count(*)::int as n from messages where card->>'t' = 'run_progress' and card->'data'->>'runId' = '${runId}'`))[0]!.n;

scenario("cards:one-progress-card-per-replay", { world: { yt: { varied: true, titles: { kesariya: KESARIYA } }, explorer: { yt: learnFirst } } }, async (w) => {
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  // From the skill page ([run]) and from a chat order the saved skill answers: one card each, never two.
  const a = await runSkill(w, sub.id, "play kesariya on youtube");
  assert.equal(await progressCards(w, a!.id), 1, "one progress card for the [run] replay");
  await w.human.say("play kesariya on youtube");
  const b = (await lastRun(w))!;
  assert.notEqual(b.id, a!.id);
  assert.equal(b.mode, "replay");
  assert.equal(await progressCards(w, b.id), 1, "one progress card for the chat order's replay");
});

scenario("cards:progress-not-ahead-of-ask", { world: { yt: { varied: true, titles: { husna: ["HUSNA - Piyush Mishra | Coke Studio"] } }, explorer: { yt: learnFirst } } }, async (w) => {
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  // The incident: the replay asks for the song; the owner answers "Husna". The live card must not sit above the ask.
  const run = (await runSkill(w, sub.id))!;
  const order = async () => (await q<{ t: string; run: string | null }>(w, `select card->>'t' as t, card->'data'->>'runId' as run from messages where user_id = '${w.user.id}' order by created_at, id`))
    .filter((m) => m.run === run.id).map((m) => m.t);
  const asked = await order();
  assert.ok(asked.includes("missing_data"), `the replay asked for the song: ${asked.join(", ")}`);
  const key = (await w.human.cards()).reverse().find((c) => c.t === "missing_data")!.data as { items: { key: string }[] };
  await w.human.answer(Object.fromEntries(key.items.map((i) => [i.key, "husna"])));
  const after = await order();
  assert.equal((await lastRun(w))?.status, "done", "the replay finished after the answer");
  assert.equal(after.filter((t) => t === "run_progress").length, 1, "one progress card");
  assert.ok(after.lastIndexOf("run_progress") > after.lastIndexOf("missing_data"), `the progress card is below the ask: ${after.join(", ")}`);
  assert.equal(watching(w), "Now playing HUSNA - Piyush Mishra | Coke Studio");
});
