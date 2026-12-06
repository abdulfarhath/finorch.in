/**
 * CORE2-0 bench, recipe rows: learned only 2 steps (chat already open), replay paused forever (PAGE_CHANGED), replay
 * for another contact, ambiguous rows, self-heal, re-learn; and the owner's YouTube order with a Sponsored row.
 * SPEC-5 §7.2 recipes:* and youtube:*. Turned green by CORE2-3.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveAndSign, loadVerifiedSkill, sql, withUser, writeSkillVersion } from "@orchesh/db";
import type { Recipe } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { q } from "../harness/checks";
import { approveSend, lastRun, runSkill, savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

async function versions(w: Parameters<typeof q>[0], subagentId: string) {
  return (await q<{ n: number }>(w, `select count(*)::int as n from skills where subagent_id = '${subagentId}'`))[0]!.n;
}

async function recipeOf(w: Parameters<typeof q>[0], subagentId: string): Promise<{ steps: { intent: string; op?: string; gate?: string }[]; start?: { url: string } }> {
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${subagentId}' order by version desc limit 1`);
  const sk = await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id));
  return sk.recipe as never;
}

scenario("recipes:teach-with-chat-already-open-full-recipe", { invariants: { skip: ["I2"] }, world: { wa: { openAtLoad: "chinnu" } } }, async (w) => {
  // chinnu's chat is open when the run starts: the saved recipe still starts at start.url with search, open, type, send.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const r = await recipeOf(w, sub.id);
  const intents = r.steps.map((s) => s.intent.toLowerCase());
  for (const want of [/search/, /open/, /type/, /send/]) assert.ok(intents.some((i) => want.test(i)), `the recipe has a ${want} step: ${JSON.stringify(intents)}`);
  assert.ok(r.start?.url, "the recipe has a start url");
});

scenario("recipes:replay-changed-list-no-pause", {}, async (w) => {
  // After learning the list changes: rotation, a new unread chat on top, and a new chat "chinnu college" that the
  // search also shows (the page after the search is no longer the recorded one).
  await waOrder(w, WA, { save: "message a contact" });
  (w.wa.opts as { contacts: readonly string[] }).contacts = ["Amma", "chinnu college", "chinnu", "Office group", "husn", "Ravi", "Test contact"];
  const sub = await savedSubagent(w);
  const run = await runSkill(w, sub.id, WA, { approve: true });
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.notEqual(end.status, "paused", "I7: the replay on a changed list does not pause");
  assert.equal(end.status, "done");
});

scenario("recipes:replay-for-another-contact", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const before = w.opened().length;
  await runSkill(w, sub.id, "message husn saying hello on whatsapp", { approve: true });
  assert.deepEqual(w.opened().slice(before), ["husn"], "the replay opened husn's chat");
  assert.deepEqual(w.sent().at(-1) && [w.sent().at(-1)!.contact, w.sent().at(-1)!.text], ["husn", "hello"]);
});

scenario("recipes:ambiguous-target-is-a-miss", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  // Two chats are now named chinnu.
  (w.wa.opts as { contacts: readonly string[] }).contacts = ["Amma", "chinnu", "Office group", "chinnu", "husn", "Ravi"];
  const before = w.ext.acts.length;
  const asked = w.model.log.length;
  await runSkill(w, sub.id, WA);
  const clicks = w.ext.acts.slice(before).filter((a) => a.op === "CLICK" && a.label === "chinnu");
  assert.equal(clicks.length, 0, "two rows match: it is a miss, never the first row");
  assert.ok(w.model.log.slice(asked).some((r) => r.tool === "explore_act" || r.tool === "act"), "self-heal (one AI look) decides");
});

scenario("recipes:self-heal-writes-new-version", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Search or start a new chat";
  const run = await runSkill(w, sub.id, WA, { approve: true });
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.equal(end.status, "done", "one self-heal, then the run ends");
  assert.equal(await versions(w, sub.id), 2, "the healed steps are the next skill version");
});

// CORE2-3 RC-9 (lib/engine/relearn.ts): two replays in a row that end in repair make the next order a learning run.
// D-core2-2e + D-rev25: in the chat's own skill path, in a new chat (route_skill's pick), and for [run it]; the guide is
// the old steps with every value masked (the new order's, the learned order's, earlier orders'); the start page is the
// old recipe's start (origin + path). A re-learn that is not saved is asked about once, never started again by itself.
const WA2 = "message husn saying hello on whatsapp";

let good: Record<string, NonNullable<ReturnType<Parameters<typeof waOrder>[0]["model"]["policy"]>>> = {};
async function twoFailedReplays(w: Parameters<typeof waOrder>[0], craft?: (subagentId: string) => Promise<void>) {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  if (craft) await craft(sub.id);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  good = { act: w.model.policy("act")!, explore_act: w.model.policy("explore_act")! };
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  for (let i = 0; i < 2; i++) {
    const r = await runSkill(w, sub.id, WA);
    const end = (await w.allRuns()).find((x) => x.id === r!.id)!;
    assert.equal(end.status, "needs_repair", `replay ${i + 1} ends in needs_repair`);
    await w.human.action({ type: "run_stop", runId: r!.id }).catch(() => undefined);
  }
  return sub;
}

type Tr = { startUrl?: string; guide?: string; relearnOf?: string };
const trOf = (r: { loopState: unknown }) => (r.loopState as { training?: Tr }).training;
const replays = async (w: Parameters<typeof waOrder>[0]) => (await w.allRuns()).filter((r) => r.mode === "replay").length;

scenario("recipes:relearn-after-two-failed-runs", { invariants: false }, async (w) => {
  const sub = await twoFailedReplays(w);
  await w.human.say(WA2);
  const next = (await lastRun(w))!;
  assert.equal(next.mode, "training", "the next order is a learning run");
  const tr = trOf(next);
  assert.equal(tr?.startUrl, "https://whatsapp.test/", "it starts from the old recipe's start page");
  assert.equal(tr?.relearnOf, sub.id, "the learning run knows which skill it re-learns");
  // The old steps are its guide, with every value masked out (R2): this order's, the learned order's. (The chat's
  // follow-up context before it is chatContext's, checked by its own rules.)
  const old = (tr?.guide ?? "").slice((tr?.guide ?? "").indexOf("The saved steps"));
  assert.match(old, /^The saved steps of this task no longer work/);
  for (const v of [/chinnu/i, /husn/i, /\bhello\b/i, /\bhi\b/i]) assert.doesNotMatch(old, v);
  const said = (await w.human.cards()).map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
  assert.ok(said.some((m) => /re-learning .*the old steps stopped working/i.test(m)), "the user is told why");
});

scenario("recipes:relearn-in-a-new-chat-and-for-run-it", { invariants: false }, async (w) => {
  const sub = await twoFailedReplays(w);
  const before = await replays(w);
  // A new chat with the same order: route_skill picks the due skill; never "I know this one" for it, never a replay.
  await w.human.newChat();
  await w.human.say(WA);
  assert.equal((await lastRun(w))!.mode, "training", "a new chat learns it again");
  assert.equal(trOf((await lastRun(w))!)?.relearnOf, sub.id);
  assert.ok(!(await w.human.cards()).some((c) => (c.data as { known?: unknown }).known), "no [run it] offer for a due skill");
  await w.human.action({ type: "run_stop", runId: (await lastRun(w))!.id }).catch(() => undefined);
  // [run it] (run_start) and [run again] on the due skill: one line with [learn again], no third replay.
  const runs = (await w.allRuns()).length;
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA });
  assert.equal(await replays(w), before, "no replay of a skill that needs re-learning");
  assert.equal((await w.allRuns()).length, runs, "and no run at all: the user chooses");
  const ask = [...(await w.human.cards())].reverse().find((c) => (c.data as { buttons?: unknown[] }).buttons);
  const learn = ((ask?.data as { buttons?: { action: { type: string; relearn?: string } }[] }).buttons ?? []).find((b) => b.action.type === "teach_start");
  assert.equal(learn?.action.relearn, sub.id, "[learn again] carries the skill it re-learns");
});

scenario("recipes:relearn-not-saved-asks-once", { invariants: false }, async (w) => {
  await twoFailedReplays(w);
  await w.human.say(WA);
  const first = (await lastRun(w))!;
  assert.equal(first.mode, "training");
  await w.human.action({ type: "run_stop", runId: first.id }).catch(() => undefined);
  // The re-learn was not saved: the next order does not start another one by itself; it asks ([learn again] [stop]).
  const runs = (await w.allRuns()).length;
  await w.human.say(WA);
  assert.equal((await w.allRuns()).length, runs, "no second re-learn by itself, no replay");
  const ask = [...(await w.human.cards())].reverse().find((c) => (c.data as { buttons?: unknown[] }).buttons);
  const labels = ((ask?.data as { buttons?: { label: string }[] }).buttons ?? []).map((b) => b.label);
  assert.deepEqual(labels, ["learn again", "stop"]);
});

scenario("recipes:relearn-saved-is-a-new-version", { invariants: false }, async (w) => {
  const sub = await twoFailedReplays(w);
  const v = await versions(w, sub.id);
  const subs = async () => Number((await q<{ n: string }>(w, `select count(*) as n from subagents`))[0]!.n);
  const before = await subs();
  // The site is fixed again; the re-learn runs and is saved: a new version of the SAME skill, so it is not due any more.
  (w.wa.opts as { searchLabel: string }).searchLabel = "Search";
  w.model.use(good);
  await waOrder(w, WA, { save: true });
  assert.equal(await versions(w, sub.id), v + 1, "saved as the next version of the old skill");
  assert.equal(await subs(), before, "no second skill");
  await runSkill(w, sub.id, WA);
  assert.equal((await lastRun(w))!.mode, "replay", "the new version replays");
});

scenario("recipes:relearn-retried-then-saved-is-a-new-version", { invariants: false }, async (w) => {
  // D-rev26 (1): a re-learn stopped, then [retry] (retry_step on the chat's run): the retried run is still the re-learn
  // of that skill, so its save is the skill's next version, not a second skill, and the skill is not due any more.
  const sub = await twoFailedReplays(w);
  const v = await versions(w, sub.id);
  const subs = async () => Number((await q<{ n: string }>(w, `select count(*) as n from subagents`))[0]!.n);
  const before = await subs();
  await w.human.say(WA);
  const first = (await lastRun(w))!;
  assert.equal(trOf(first)?.relearnOf, sub.id);
  await w.human.action({ type: "run_stop", runId: first.id });
  (w.wa.opts as { searchLabel: string }).searchLabel = "Search";
  w.model.use(good);
  await w.human.action({ type: "run_retry", runId: first.id });
  const again = (await lastRun(w))!;
  assert.notEqual(again.id, first.id, "a new run");
  assert.equal(again.mode, "training");
  assert.equal(trOf(again)?.relearnOf, sub.id, "the retried run keeps relearnOf");
  await approveSend(w);
  await w.human.save();
  assert.equal(await versions(w, sub.id), v + 1, "saved as the next version of the old skill");
  assert.equal(await subs(), before, "no second skill");
  await runSkill(w, sub.id, WA);
  assert.equal((await lastRun(w))!.mode, "replay", "not due any more: it replays");
});

scenario("recipes:relearn-guide-and-start-hold-no-value", { invariants: false }, async (w) => {
  // D-rev26/27 (4, E): the live version a re-learn reads has a start page with the learned order's value in its path and
  // query (/results?search_query=husn+song) and a format 3 style literal intent. Neither the guide nor the new run's
  // start page holds a value. (Fixture: the crafted version is written after the two failed replays and those replays
  // are put on it, so a replay's self-heal of the odd start page cannot write a newer version first.)
  const sub = await twoFailedReplays(w);
  const [k] = await q<{ id: string }>(w, `select id from skills where subagent_id = '${sub.id}' order by version desc limit 1`);
  const crafted = await withUser(appDb(), w.user.id, async (tx) => {
    const live = await loadVerifiedSkill(tx, k!.id);
    const r = live.recipe as Recipe;
    const steps = r.steps.map((x, i) => (i === 1 ? { ...x, intent: "open chinnu's chat" } : x));
    const recipe = { ...r, start: { ...r.start!, url: `${new URL(r.start!.url).origin}/results?search_query=husn+song` }, steps };
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": recipe, "fieldmap.json": live.fieldmap, "gates.json": live.gates } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
    return v.id;
  });
  await w.db.owner.execute(sql`update runs set skill_id = ${crafted} where mode = 'replay' and skill_id = ${k!.id}`);
  await w.human.say(WA2);
  const next = (await lastRun(w))!;
  assert.equal(next.mode, "training");
  const tr = trOf(next);
  assert.equal(tr?.relearnOf, sub.id);
  assert.equal(tr?.startUrl, "https://whatsapp.test/", "the start page is the site's origin, no query");
  const old = (tr?.guide ?? "").slice((tr?.guide ?? "").indexOf("The saved steps"));
  assert.match(old, /^The saved steps of this task no longer work/);
  assert.match(old, /Start from https:\/\/whatsapp\.test\/\./);
  for (const v of [/chinnu/i, /husn/i, /search_query/i, /results/i, /\bhello\b/i, /\bhi\b/i]) assert.doesNotMatch(old, v);
  assert.doesNotMatch(tr?.startUrl ?? "", /results|husn|\?/, "the start page holds no path or query of the old order");
});

scenario("youtube:play-right-result-past-sponsored-row", {}, async (w) => {
  // Learned with "husn song" and no ad; the saved skill then plays another song while a Sponsored row is on top of the
  // results (the owner's YouTube skill is for any song). The watch page must play that song, never the ad.
  await ytOrder(w, "play husn song on youtube", { save: "play a song" });
  const sub = await savedSubagent(w);
  (w.yt.opts as { sponsored: boolean }).sponsored = true;
  await runSkill(w, sub.id, "play kesariya on youtube");
  const page = w.probe(w.ext.tab);
  assert.match(String(page?.watching ?? ""), /^Now playing kesariya/i, `the watch page: ${JSON.stringify(page?.watching)}`);
  assert.doesNotMatch(String(page?.watching ?? ""), /\(ad\)/);
});
