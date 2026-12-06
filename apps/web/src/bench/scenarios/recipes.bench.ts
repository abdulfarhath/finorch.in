/**
 * CORE2-0 bench, recipe rows: learned only 2 steps (chat already open), replay paused forever (PAGE_CHANGED), replay
 * for another contact, ambiguous rows, self-heal, re-learn; and the owner's YouTube order with a Sponsored row.
 * SPEC-5 §7.2 recipes:* and youtube:*. Turned green by CORE2-3.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { loadVerifiedSkill, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { q } from "../harness/checks";
import { lastRun, runSkill, savedSubagent, waOrder, ytOrder } from "../harness/flows";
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

// CORE2-3 landed RC-9 (a replay that could not do a step after self-heal is marked in loop_state.needsRepair; two in a
// row make the next order a learning run from start: lib/engine/relearn.ts, checked with this flow on lane/core2-3).
// D-core2-2e: the chat's own skill due a re-learn is learned again (guide: the old steps, masked), not replayed.
scenario("recipes:relearn-after-two-failed-runs", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  for (let i = 0; i < 2; i++) {
    const r = await runSkill(w, sub.id, WA);
    const end = (await w.allRuns()).find((x) => x.id === r!.id)!;
    assert.equal(end.status, "needs_repair", `replay ${i + 1} ends in needs_repair`);
    await w.human.action({ type: "run_stop", runId: r!.id }).catch(() => undefined);
  }
  await w.human.say(WA);
  const next = (await lastRun(w))!;
  assert.equal(next.mode, "training", "the next order is a learning run");
  const tr = (next.loopState as { training?: { startUrl?: string; guide?: string } }).training;
  assert.ok(tr?.startUrl, "it starts from start");
  // D-core2-2e: the old steps are its guide (relearnGuideOf), with the order's values masked out (R2).
  assert.match(tr?.guide ?? "", /saved steps of this task no longer work/);
  assert.doesNotMatch(tr?.guide ?? "", /chinnu/i);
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
