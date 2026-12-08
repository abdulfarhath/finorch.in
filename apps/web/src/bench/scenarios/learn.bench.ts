/**
 * L1 + L2 bench (8 Dec 2026): learn from every run. Each row fails without its fix (proof in the commit report).
 *   L1  skills found by meaning (lib/skills/similar.ts), offered at route_skill and at the end of a learning run.
 *   L2  site step memory (lib/skills/step-memory.ts): the element that worked and the wait the page needed.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { eq, sql, resolverCache, runSteps, siteStepMemory, skills, skillVectors, subagents, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { routeSkill, savedSkillList } from "@/lib/route-skill";
import { embed, cosine, LIKELY } from "@/lib/skills/similar-core";
import { likelyFor, textsOf } from "@/lib/skills/similar";
import { learnPost, runLabelOf } from "@/lib/skills/step-learn";
import { recallStep, recordStep } from "@/lib/skills/step-memory";
import { FIXTURE_ORDERS, FIXTURE_SKILLS, HELD_OUT_ORDERS } from "@/lib/skills/similar.fixtures";
import { lastCard, lastRun, runSkill, savedSubagent, waOrder, approveSend } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NAME = "Chat message sending";

/** The user's saved list as route_skill reads it, and what the matcher says of an order. */
const likely = (w: World, order: string) =>
  w.as(() => withUser(appDb(), w.user.id, async (tx) => likelyFor(tx, w.user.id, order, textsOf(await savedSkillList(tx)), 5)));

/** The <skills> block of a route_skill request (the prompt's own rules also name the mark). */
const inSkills = (text: string) => /<skills>([\s\S]*?)<\/skills>/.exec(text)?.[1] ?? "";

const stepRows = (w: World) => w.db.owner.select().from(siteStepMemory).where(eq(siteStepMemory.userId, w.user.id));

/** Learns the WhatsApp skill once and saves it as "Chat message sending". */
async function learned(w: World) {
  await waOrder(w, WA, { save: NAME });
  return savedSubagent(w);
}

// ── L1: skills by meaning ──────────────────────────────────────────────────────────────────────────────────────────

scenario("learn:msg-chinnu-finds-chat-message-sending", {}, async (w) => {
  const sub = await learned(w);
  for (const order of ["msg chinnu", "ping chinnu on wa", "text chinnu"]) {
    const hits = await likely(w, order);
    assert.equal(hits[0]?.id, sub.id, `"${order}" finds ${NAME}`);
  }
  // The model reads that list: the skill's line is marked, so the route check can confirm it (code decides the threshold).
  await w.as(() => withUser(appDb(), w.user.id, (tx) => routeSkill(tx, { userId: w.user.id }, "msg amma", { needSite: true }))); // a name that is no value of an earlier run (I9)
  const asked = w.model.byTool("route_skill").at(-1)!;
  assert.match(inSkills(asked.text), new RegExp(`id=${sub.id} .*likely-same-meaning: yes`), "the skill line carries the code's mark");
  // A vector is stored next to the skill version (labels only), once.
  const vec = await w.db.owner.execute(`select count(*)::int as n from skill_vectors where user_id = '${w.user.id}'`);
  assert.equal((vec.rows[0] as { n: number }).n, 1);
});

scenario("learn:hinglish-order-finds-skill", {}, async (w) => {
  const sub = await learned(w);
  for (const order of ["chinnu ko hi bhejo", "husn ko wa pe bhej do ki aa jao", "chinnu ko msg karo"]) {
    assert.equal((await likely(w, order))[0]?.id, sub.id, `"${order}" finds ${NAME}`);
  }
});

scenario("learn:unrelated-order-finds-nothing", {}, async (w) => {
  await learned(w);
  for (const order of ["convert a pdf to word", "book a train ticket to chennai", "check my bank balance", "what is the weather today"]) {
    assert.deepEqual(await likely(w, order), [], `"${order}" finds no saved skill`);
  }
  await w.as(() => withUser(appDb(), w.user.id, (tx) => routeSkill(tx, { userId: w.user.id }, "convert a pdf to word", { needSite: true })));
  assert.doesNotMatch(inSkills(w.model.byTool("route_skill").at(-1)!.text), /likely-same-meaning/, "no line is marked");
});

scenario("learn:learn-end-offers-update-not-duplicate", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const sub = await learned(w);
  // The same task learned again under other words in a new chat: the result card offers [Update <skill>].
  // Tonight's slip: the same task is learned again in a new chat ([learn it again] on "I know this one"), under other words.
  // Merged with lane/fixg: ONE update path, fixg's (same site AND same order action; no meaning match).
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{orderAction}', '"send_message"'::jsonb) where skill_id in (select id from skills where subagent_id = ${sub.id})`);
  await w.human.newChat();
  const ORDER = "send hi to chinnu on whatsapp";
  await w.human.say(ORDER);
  await w.human.action({ type: "teach_start", mode: "training", taskText: ORDER, startUrl: "https://whatsapp.test/", orderAction: "send_message" });
  await approveSend(w);
  const card = await lastCard(w, "result");
  const save = card?.data.save as { draftSkillId: string; similar?: { subagentId: string; name: string } } | undefined;
  assert.ok(save, "the learning run ends with a result card with [Save]");
  assert.deepEqual(save.similar, { subagentId: sub.id, name: NAME }, "the card offers [Update] for the saved skill");
  // [Update]: the draft becomes the next version of the saved skill; no second skill appears.
  const r = await w.as(() => w.human.action({ type: "subagent_update", draftSkillId: save.draftSkillId, subagentId: sub.id }));
  assert.ok(r === undefined || !("error" in (r as object)), `update accepted: ${JSON.stringify(r)}`);
  const subs = await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id));
  assert.equal(subs.length, 1, "no duplicate skill");
  const vs = await w.db.owner.select({ v: skills.version, s: skills.status }).from(skills).where(eq(skills.subagentId, sub.id));
  assert.deepEqual(vs.map((x) => `${x.v}:${x.s}`).sort(), ["1:retired", "2:approved"], "v2 is signed and live, v1 retired");
});

test("learn:accuracy-table", () => {
  // The fixture set: 44 tuning orders + 20 held out (written after the method was frozen). Printed for the report.
  const vs = FIXTURE_SKILLS.map((s) => ({ id: s.id, vec: embed(s.doc) }));
  const score = (list: { order: string; want: string | null }[]) => {
    let ok = 0;
    for (const o of list) {
      const best = vs.map((s) => ({ id: s.id, sc: cosine(embed(o.order), s.vec) })).sort((a, b) => b.sc - a.sc)[0]!;
      if ((best.sc >= LIKELY ? best.id : null) === o.want) ok++;
    }
    return ok;
  };
  const a = score(FIXTURE_ORDERS), b = score(HELD_OUT_ORDERS);
  console.log(`L1 accuracy (concept+trigram, threshold ${LIKELY}): tuning ${a}/${FIXTURE_ORDERS.length}, held out ${b}/${HELD_OUT_ORDERS.length}`);
  assert.ok(FIXTURE_ORDERS.length + HELD_OUT_ORDERS.length >= 30);
  assert.ok(a / FIXTURE_ORDERS.length >= 0.95, "tuning set");
  assert.ok(b / HELD_OUT_ORDERS.length >= 0.85, "held-out set");
});

// ── L2: site step memory ───────────────────────────────────────────────────────────────────────────────────────────

scenario("learn:step-memory-written-after-run", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const sub = await learned(w);
  const first = await stepRows(w);
  assert.ok(first.some((r) => r.stepKey === "type:search" && r.role === "textbox" && r.label === "Search" && r.okRuns === 1), `training wrote the search box: ${JSON.stringify(first.map((r) => r.stepKey))}`);
  assert.ok(first.every((r) => r.site === "whatsapp.test"));
  await runSkill(w, sub.id, WA, { approve: true });
  assert.equal((await lastRun(w))?.mode, "replay");
  const after = (await stepRows(w)).find((r) => r.stepKey === "type:search" && r.role === "textbox");
  assert.equal(after?.okRuns, 2, "the replay counted too");
  assert.ok(after!.score > 1 && after!.score < 2, "newer runs weigh more: the old run decayed");
  assert.equal(after?.fails, 0);
});

const slow = (w: World, ms: number) => { (w.wa.opts as { slowMs: number }).slowMs = ms; };
const heals = (w: World) => w.model.byTool("explore_act").length;

const methodsOf = async (w: World, runId: string) =>
  (await w.db.owner.select({ m: runSteps.method, ok: runSteps.ok }).from(runSteps).where(eq(runSteps.runId, runId))).map((r) => `${r.m}:${r.ok}`);

scenario("learn:replay-uses-learned-wait", { invariants: false, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const sub = await learned(w);
  slow(w, 3000); // the page shows its chats only after 3 s (tonight: WhatsApp acted on before it was loaded)
  const first = await runSkill(w, sub.id, WA, { approve: true });
  // Merged with lane/fixg: the readiness back-off (0.5 + 1 + 2 s looks) owns the wait; learnPre never waits. The first replay
  // succeeds by itself and no heal runs.
  assert.equal(first?.status, "done", "the first replay waited for the page with the back-off");
  // The same replay again: the same back-off, no learnPre probes (the 0.5 s + 1 s pair), no heal, the saved steps do it.
  const n = w.ext.waits.length, explored = heals(w);
  const second = (await runSkill(w, sub.id, WA, { approve: true }))!;
  assert.equal(second.status, "done", "the second replay succeeds on the slow page");
  assert.deepEqual(w.ext.waits.slice(n).map((x) => x.ms).filter((ms) => ms > 0), [500, 1000, 2000], "one owner of the wait: the back-off ladder, no second probe ladder");
  assert.equal(heals(w), explored, "no heal: no explorer turn");
  assert.ok((await methodsOf(w, second.id)).every((m) => /^(rule|cache|human):true$/.test(m)), `every step by the saved steps: ${(await methodsOf(w, second.id)).join(", ")}`);
});

scenario("learn:replay-prefers-element-that-worked", { invariants: false, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const sub = await learned(w);
  // A site update renames the search box. The first replay heals (one explorer turn) and finds the new box.
  (w.wa.opts as { searchLabel: string }).searchLabel = "Search or start new chat";
  const first = await runSkill(w, sub.id, WA, { approve: true });
  assert.equal(first?.status, "done", "the first replay healed the renamed box");
  const row = (await stepRows(w)).find((r) => r.stepKey === "type:search" && r.label === "Search or start new chat");
  assert.equal(row?.healedFrom, "Search", "memory keeps what the heal changed");
  // The healed version is not kept (the owner went back to v1): only the memory knows the new box.
  const vs = await w.db.owner.select().from(skills).where(eq(skills.subagentId, sub.id));
  assert.equal(vs.length, 2, "the heal made v2");
  for (const v of vs) await w.db.owner.update(skills).set({ status: v.version === 1 ? "approved" : "retired" }).where(eq(skills.id, v.id));
  // The resolver cache is per step and per page and is gone too (a new page signature, or a skill version that came later);
  // the site memory is per site and outlives it.
  await w.db.owner.delete(resolverCache).where(eq(resolverCache.userId, w.user.id));
  const explored = heals(w);
  const second = (await runSkill(w, sub.id, WA, { approve: true }))!;
  assert.equal(second.status, "done");
  assert.equal(heals(w), explored, "the second replay prefers the box that worked: no heal");
  assert.ok((await methodsOf(w, second.id)).every((m) => /^(rule|cache|human):true$/.test(m)), "by the saved steps, not a repair");
});

scenario("learn:failing-element-dropped-after-3", {}, async (w) => {
  const rec = (ok: boolean, label = "Search or start") => w.as(() => withUser(appDb(), w.user.id, (tx) =>
    recordStep(tx, { userId: w.user.id, site: "whatsapp.test", stepKey: "type:search", role: "textbox", label, ok, tries: 1 })));
  const prefer = () => w.as(() => withUser(appDb(), w.user.id, async (tx) => (await recallStep(tx, w.user.id, "whatsapp.test", "type:search")).prefer?.label));
  await rec(true);
  await rec(true);
  await rec(true, "Search");
  assert.equal(await prefer(), "Search or start", "the element that worked twice is preferred over one that worked once");
  await rec(false);
  await rec(false);
  assert.equal((await stepRows(w)).find((r) => r.label === "Search or start")?.fails, 2, "two failures: kept");
  assert.equal(await prefer(), "Search", "two failures weigh it down below the element that did not fail");
  await rec(false);
  assert.equal((await stepRows(w)).filter((r) => r.label === "Search or start").length, 0, "the third failure in a row drops it");
  assert.equal(await prefer(), "Search", "the other element that works is preferred now");
  // A success in between resets the count: two fails, a win, two fails again keeps it.
  await rec(true, "Search or start"); await rec(false, "Search or start"); await rec(false, "Search or start"); await rec(true, "Search or start"); await rec(false, "Search or start"); await rec(false, "Search or start");
  assert.equal((await stepRows(w)).filter((r) => r.label === "Search or start").length, 1, "failures count in a row");
});

scenario("learn:no-values-stored", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  const sub = await learned(w);
  await runSkill(w, sub.id, WA, { approve: true });
  const run = (await lastRun(w))!;
  // An element whose label IS a run value (the chat row "chinnu", the typed word "hi") reaches the recorder: it is stored as a template or not at all.
  const vals = ["chinnu", "hi"];
  const snap = { els: [{ id: 1, role: "textbox", label: "chinnu" }, { id: 2, role: "row", label: "hi" }] } as never;
  const pre = { step: { op: "TYPE", target: { role: "textbox", label: ["Search"] } }, snap, key: "type:search", missed: false, waited: 0, found: true, learnedWait: 0 } as never;
  for (const id of [1, 2]) {
    await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const runIn = <T>(fn: (t: typeof tx) => Promise<T>) => fn(tx);
      const c = { userId: w.user.id, site: "whatsapp.test", run: runIn, look: async () => undefined, labelOf: runLabelOf(runIn, run.id) };
      await learnPost(c, pre, { op: "TYPE", target: { role: "textbox", label: ["Search"] } } as never, { ok: true, targetId: id, tries: 1, pageSig: "p" });
    }));
  }
  const text = JSON.stringify(await stepRows(w)) + JSON.stringify(await w.db.owner.select().from(skillVectors).where(eq(skillVectors.userId, w.user.id)));
  for (const v of vals) assert.doesNotMatch(text, new RegExp(`"${v}"|${v}`, "i"), `the order value "${v}" is in no stored row`);
  assert.ok((await stepRows(w)).length >= 2, "rows were written");
  const doc = await w.as(() => withUser(appDb(), w.user.id, async (tx) => (await savedSkillList(tx)).map((s) => s.doc).join("|")));
  for (const v of vals) assert.doesNotMatch(doc, new RegExp(`\\b${v}\\b`, "i"), `the skill's meaning text holds no "${v}"`);
});
