/**
 * EXT (lane Y) bench: an extend run plays a saved skill's steps as code acts, then the explorer learns the rest; a declared
 * loop is code (replay walks it, training plays it); one Yes covers N sends, bound to run + step + count + the values' hash;
 * finish writes update / new / none. Rows (each fails without its fix, see the commit message):
 *   prefix-then-explorer, repeat-is-a-code-loop, over-cap-asks (training and replay), one-yes-covers-n-bound-by-hash,
 *   changed-value-reasks, one-at-a-time-asks-each, no-acts-while-gate-held-in-prefix, ai-never-sees-values,
 *   finish-update-writes-version-n-plus-1-old-intact, finish-new-leaves-old-unchanged, finish-none-writes-nothing,
 *   replay-walks-loop, old-recipe-replays-byte-equal.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, approveAndSign, auditLog, canonicalJson, eq, loadVerifiedSkill, putRunValue, putTaskState, runSteps, skillFiles, skills, subagents, withUser, workSessions } from "@orchesh/db";
import { zRecipe, type Recipe } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { beginExtend } from "@/lib/engine/extend";
import { approveCheck } from "@/lib/engine/approve";
import { finishExtend } from "@/lib/engine/finish";
import { expandRepeat } from "@/lib/engine/repeat";
import { scopeRunValues } from "@/lib/start-values";
import { proposeFromOrder } from "@/lib/order-values";
import { sendToRun } from "@/lib/ws/gateway";
import type { FinishExtendChoice } from "@/lib/engine/extend-types";
import { runById, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { tick } from "../harness/browser";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

/** What lane X's [Use skill + learn the extra] does: a training run for the order, its values, the extend plan, the start. */
async function startExtend(w: World, subagentId: string, order: string, repeatCount?: number, propose = true, hold = false): Promise<string> {
  const chatId = w.human.chatId!;
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const session = await userSession(tx, w.user.id);
    if (session.chatId !== chatId) await tx.update(workSessions).set({ chatId }).where(eq(workSessions.id, session.id));
    const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId, goal: order, startUrl: "https://whatsapp.test/" });
    await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null, chatId });
    if (propose) await proposeFromOrder(tx, { userId: w.user.id, sessionId: session.id, runId }, order);
    await putTaskState(tx, { userId: w.user.id, chatId, runId, goal: order, site: "whatsapp.test", status: "open" });
    await beginExtend(tx, { id: w.user.id }, runId, { extendOf: subagentId, ...(repeatCount !== undefined ? { repeatCount } : {}) });
    return runId;
  }));
  const started = w.ext.start({ run_id: runId, mode: "training", title: order, start_url: "https://whatsapp.test/" } as never);
  if (hold) await w.ext.control("pause"); // the owner holds the run before the first saved step
  await started;
  await w.idle();
  return runId;
}

/** What the [Yes, N] handler of lane X does: the button's gate id (marked `~all`) goes to approveCheck, the frame to the extension. */
async function yesAll(w: World, runId: string, between?: () => Promise<void>): Promise<boolean> {
  const b = await w.human.button(/^Yes, \d+/);
  if (!b) return false;
  const n = Number(/\d+/.exec((await w.human.button(/^Yes, \d+/))!.label)![0]);
  const c = await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, runId, String(b.action.gateId))));
  if (!c.ok) return false;
  for (let i = 0; i < n; i++) w.human.goAheads.push(tick()); // one Yes for N sends: N go-aheads for I6
  await between?.();
  sendToRun(runId, c.frame);
  await w.idle();
  return true;
}

/** "yes" at the field review (the values are right), the learning run's first stop before a Send. */
async function reviewYes(w: World): Promise<void> {
  await w.human.say("yes");
}

const learn = async (w: World) => {
  await waOrder(w, WA, { save: "message a contact" });
  return savedSubagent(w);
};

const sentCount = (w: World) => w.sent().length;
const runOf = async (w: World, id: string) => (await runById(w, id))!;
const extOf = async (w: World, id: string) => (await runOf(w, id)).loopState.training!.extend!;
const audits = async (w: World, action: string) => (await w.db.owner.select().from(auditLog).where(and(eq(auditLog.userId, w.user.id), eq(auditLog.action, action))));

/** The whole extend run with a loop of `n` sends, as the owner does it: values right, one Yes for all. */
async function extendLoop(w: World, sub: { id: string }, n: number): Promise<string> {
  const id = await startExtend(w, sub.id, WA, n);
  await reviewYes(w);
  assert.ok(await yesAll(w, id), "the loop card has [Yes, N]");
  return id;
}

const finish = (w: World, runId: string, choice: FinishExtendChoice, name?: string) =>
  w.as(() => withUser(appDb(), w.user.id, (tx) => finishExtend(tx, runId, choice, name ? { name } : {})));

scenario("prefix-then-explorer", {}, async (w) => {
  const sub = await learn(w);
  const before = w.model.log.length;
  const id = await startExtend(w, sub.id, WA);
  await reviewYes(w);
  await w.human.yes();
  const run = await runOf(w, id);
  assert.equal(run.status, "done");
  const asked = w.model.log.slice(before).filter((r) => r.tool === "explore_act");
  assert.ok(asked.length >= 1, "the explorer took over after the saved steps");
  const acts = asked.map((r) => JSON.stringify(r.answer ?? {})).join("\n");
  assert.ok(!/search/i.test(acts) && !/open the chat/i.test(acts), `the explorer never did the saved search / open: ${acts.slice(0, 200)}`);
  assert.ok(asked[0]!.text.includes("open the chat"), "the explorer's first request already lists the saved steps as done");
  assert.ok(asked[0]!.text.includes("Saved steps, already done by code"), "its guide says the saved steps are done");
  const steps = run.loopState.training!.steps;
  assert.deepEqual(steps.slice(0, 2).map((s) => s.id), ["s01", "s02"], "the saved steps are saved again as the run's own first steps");
  const rows = await w.db.owner.select().from(runSteps).where(eq(runSteps.runId, id));
  assert.ok(rows.filter((r) => ["s01", "s02"].includes(r.stepId)).every((r) => r.aiTurns === 0), "no model turn for a played step");
  assert.deepEqual(w.typed("whatsapp.test").filter((t) => t.box === "message").map((t) => t.text), ["hi", "hi"], "the message was typed once more by the run");
});

scenario("repeat-is-a-code-loop", {}, async (w) => {
  const sub = await learn(w);
  const before = w.model.log.length;
  const sent0 = sentCount(w);
  const id = await extendLoop(w, sub, 3);
  const run = await runOf(w, id);
  assert.equal(run.status, "done");
  assert.equal(sentCount(w) - sent0, 3, "three sends");
  const asked = w.model.log.slice(before).filter((r) => r.tool === "explore_act");
  const ops = asked.map((r) => JSON.stringify(r.answer ?? {}));
  assert.ok(ops.every((a) => !/"op":"(TYPE|GATE|CLICK)"/.test(a)), `the explorer learned no send and no typing: ${ops.join(" ")}`);
  const steps = run.loopState.training!.steps;
  assert.equal(steps.filter((s) => s.gate === "SUBMIT").length, 3, "each send is its own saved step");
  assert.equal(steps.length, 2 + 3 * 2, "search, open, then (type, send) three times");
  const ex = await extOf(w, id);
  assert.equal(ex.repeat?.count, 3);
});

scenario("over-cap-asks", {}, async (w) => {
  const sub = await learn(w);
  // Training: a count over the cap is refused with an ask; no run is left behind.
  const runs0 = (await w.allRuns()).length;
  await assert.rejects(() => startExtend(w, sub.id, WA, 21, false), /at most 20/);
  assert.equal((await w.allRuns()).length, runs0, "the refused start left no run");
  // Replay of a skill that declares the loop: no count -> the owner is asked; 25 -> asked again; 2 -> two sends.
  const id = await extendLoop(w, sub, 3);
  await finish(w, id, "update");
  const sent0 = sentCount(w);
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA });
  const run = (await w.allRuns()).at(-1)!;
  assert.equal(run.mode, "replay");
  const ask = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(ask && JSON.stringify(ask.data).includes("session.repeat_count"), "no count: the owner is asked how many times");
  assert.equal(sentCount(w), sent0, "nothing was sent while the count is missing");
  await w.human.answer({ "session.repeat_count": "25" });
  const again = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data");
  assert.ok(again && JSON.stringify(again.data).includes("at most 20"), "25 is over the cap: asked again, with the cap said");
  assert.equal(sentCount(w), sent0, "nothing was sent for 25");
  await w.human.answer({ "session.repeat_count": "2" });
  const now = await runOf(w, run.id);
  assert.ok(now.status !== "failed", `the run goes on with 2 (${now.status})`);
  assert.equal(now.status, "ready_to_submit", "the replay stops at the field review, as every replay does");
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.equal((await w.human.button(/^Yes, 2/))?.label, "Yes, 2", "two sends are asked once");
  assert.equal(sentCount(w), sent0, "nothing sent before the Yes");
  assert.ok(await yesAll(w, run.id));
  assert.equal(sentCount(w) - sent0, 2, "one Yes, two sends: the replay walked the loop twice");
});

scenario("one-yes-covers-n-bound-by-hash", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  const card = (await w.human.cards()).filter((c) => c.t === "text").map((c) => String(c.data.markdown)).at(-1)!;
  assert.match(card, /Send \*\*Message\*\* to \*\*Contact\*\*, 3 times\?/, "the card names the labels and the count");
  assert.ok(await w.human.button("one at a time") && await w.human.button("No"), "and the two other choices");
  assert.ok(await yesAll(w, id));
  assert.equal(sentCount(w) - sent0, 3, "one Yes sent three");
  const clicks = await audits(w, "run.approve_click");
  assert.equal(clicks.filter((c) => String(c.target).includes("covered by the owner's Yes")).length, 2, "sends 2 and 3 each have their own covered audit row (send 1 is the owner's click, audited by the chat action)");
  const run = await runOf(w, id);
  assert.equal(run.loopState.training!.steps.filter((s) => s.gate === "SUBMIT").length, 3, "every send is its own step");
  assert.equal(run.loopState.cover, undefined, "the cover ended with the last covered send");
});

scenario("changed-value-reasks", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  // The owner's Yes is granted; before the first send goes the count value is changed (another count: the bind hash differs).
  await yesAll(w, id, async () => {
    await w.as(() => withUser(appDb(), w.user.id, (tx) => putRunValue(tx, { userId: w.user.id, runId: id, name: "session.repeat_count", value: "5", source: "you" })));
  });
  assert.equal(sentCount(w) - sent0, 1, "only the first send went; the changed value ended the cover");
  assert.equal((await runOf(w, id)).status, "waiting_human");
  const run = await runOf(w, id);
  assert.equal(run.status, "waiting_human", "the run asks again");
  assert.equal(run.loopState.cover, undefined, "the cover is gone");
  assert.ok(await w.human.button("Yes"), "the second send is asked on its own");
  await w.human.yes();
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 3, "each remaining send needed its own Yes");
});

scenario("one-at-a-time-asks-each", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  w.human.goAheads.push(tick());
  await w.human.click("one at a time");
  assert.equal(sentCount(w) - sent0, 1, "the first send went on its own Yes");
  assert.equal((await runOf(w, id)).status, "waiting_human");
  assert.equal((await runOf(w, id)).loopState.cover, undefined, "no cover was granted");
  assert.ok(await w.human.button("Yes"));
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 2, "the second needed its own Yes");
  assert.equal((await runOf(w, id)).status, "waiting_human");
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 3);
  assert.equal((await runOf(w, id)).status, "done");
});

scenario("ai-never-sees-values", {}, async (w) => {
  // An old skill whose step intents hold the contact's name (a recipe written before intents were templates).
  const sub = await learn(w);
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const [live] = await tx.select().from(skills).where(eq(skills.subagentId, sub.id));
    const r = (await loadVerifiedSkill(tx, live!.id));
    const steps = r.recipe.steps.map((s) => (s.id === "s01" ? { ...s, intent: "search chinnu" } : s.id === "s02" ? { ...s, intent: "open chinnu's chat" } : s));
    const { writeSkillVersion } = await import("@orchesh/db");
    const v2 = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": { ...r.recipe, steps }, "fieldmap.json": r.fieldmap, "gates.json": r.gates } as never });
    await approveAndSign(tx, { skillId: v2.id, userId: w.user.id });
  }));
  const before = w.model.log.length;
  const id = await startExtend(w, sub.id, WA, 2);
  await reviewYes(w);
  await yesAll(w, id);
  const asked = w.model.log.slice(before).filter((r) => r.tool === "explore_act");
  assert.ok(asked.length >= 1);
  const guide = asked.map((r) => r.text.slice(r.text.indexOf("A saved skill already does")));
  for (const g of guide) {
    assert.ok(g.startsWith("A saved skill"), "the explorer reads the extend guide");
    assert.ok(!/chinnu/i.test(g.split("Learn only")[0]!), "the saved steps in the guide hold no value (masked)");
  }
  const done = asked.map((r) => r.text).join("\n");
  assert.ok(!/search chinnu|open chinnu/i.test(done), "the done list holds no value either");
  assert.equal((await runOf(w, id)).status, "done");
});


const recipeOf = (w: World, skillId: string) => w.as(() => withUser(appDb(), w.user.id, async (tx) => (await loadVerifiedSkill(tx, skillId)).recipe));
const liveSkill = async (w: World, subagentId: string) => (await w.db.owner.select().from(skills).where(eq(skills.subagentId, subagentId))).sort((a, b) => b.version - a.version)[0]!;

scenario("finish-update-writes-version-n-plus-1-old-intact", {}, async (w) => {
  const sub = await learn(w);
  const v1 = await liveSkill(w, sub.id);
  const oldRecipe = await recipeOf(w, v1.id);
  const filesBefore = await w.db.owner.select().from(skillFiles).where(eq(skillFiles.skillId, v1.id));
  const id = await extendLoop(w, sub, 3);
  const r = await finish(w, id, "update");
  assert.ok(r.choice === "update" && r.written && r.version === v1.version + 1 && r.subagentId === sub.id, "the next version of the same agent");
  const all = await w.db.owner.select().from(skills).where(eq(skills.subagentId, sub.id));
  assert.equal(all.length, 2, "one more version, none lost");
  assert.equal(all.find((s) => s.id === v1.id)!.contentHash, v1.contentHash, "the old version's hash is unchanged");
  assert.deepEqual(await w.db.owner.select().from(skillFiles).where(eq(skillFiles.skillId, v1.id)), filesBefore, "the old version's files are unchanged");
  const next = await recipeOf(w, r.skillId);
  assert.deepEqual(next.repeat, { from: "s03", to: "s04", count: "session.repeat_count" }, "the new version declares the loop");
  assert.equal(canonicalJson(next.steps), canonicalJson(oldRecipe.steps), "the saved steps are kept byte for byte (the loop is the new part)");
  assert.equal((await audits(w, "run.extend.update")).length, 1);
  await assert.rejects(() => finish(w, id, "new"), /already|decided/i, "one choice per run");
});

scenario("finish-new-leaves-old-unchanged", {}, async (w) => {
  const sub = await learn(w);
  const v1 = await liveSkill(w, sub.id);
  const filesBefore = await w.db.owner.select().from(skillFiles).where(eq(skillFiles.skillId, v1.id));
  const subsBefore = (await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length;
  const id = await extendLoop(w, sub, 3);
  const r = await finish(w, id, "new", "message a contact three times");
  assert.ok(r.choice === "new" && r.written && r.subagentId !== sub.id, "a copied agent");
  const subsAfter = await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id));
  assert.equal(subsAfter.length, subsBefore + 1);
  assert.equal(subsAfter.find((s) => s.id === r.subagentId)!.name, "message a contact three times");
  assert.deepEqual((await w.db.owner.select().from(skills).where(eq(skills.subagentId, sub.id))).map((s) => [s.id, s.contentHash, s.version, s.status]), [[v1.id, v1.contentHash, v1.version, v1.status]], "the old agent still has its one, unchanged version");
  assert.deepEqual(await w.db.owner.select().from(skillFiles).where(eq(skillFiles.skillId, v1.id)), filesBefore);
  const next = await recipeOf(w, r.skillId);
  assert.equal(next.repeat?.from, "s03");
  assert.equal(next.steps.length, 4);
});

scenario("finish-none-writes-nothing", {}, async (w) => {
  const sub = await learn(w);
  const skillsBefore = (await w.db.owner.select().from(skills).where(eq(skills.userId, w.user.id))).length;
  const subsBefore = (await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length;
  const id = await extendLoop(w, sub, 3);
  const r = await finish(w, id, "none");
  assert.deepEqual(r, { choice: "none", written: false });
  assert.equal((await w.db.owner.select().from(skills).where(eq(skills.userId, w.user.id))).length, skillsBefore, "no skill row");
  assert.equal((await w.db.owner.select().from(subagents).where(eq(subagents.userId, w.user.id))).length, subsBefore, "no agent row");
  assert.equal((await audits(w, "run.extend.none")).length, 1);
});

scenario("replay-walks-loop", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendLoop(w, sub, 3);
  await finish(w, id, "update");
  const sent0 = sentCount(w);
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA });
  const run = (await w.allRuns()).at(-1)!;
  assert.equal(run.mode, "replay");
  await w.human.answer({ "session.repeat_count": "3" });
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.match((await w.human.button(/^Yes, 3/))?.label ?? "", /Yes, 3/, "the replay asks once for the three sends");
  assert.ok(await yesAll(w, run.id));
  assert.equal(sentCount(w) - sent0, 3, "count 3: three sends");
  const rows = (await w.db.owner.select().from(runSteps).where(eq(runSteps.runId, run.id))).map((r) => r.stepId).sort();
  assert.deepEqual(rows, ["s01", "s02", "s03", "s03.r2", "s03.r3", "s04", "s04.r2", "s04.r3"], "every iteration is its own step row");
  assert.equal((await runOf(w, run.id)).status, "done");
});

scenario("old-recipe-replays-byte-equal", {}, async (w) => {
  const sub = await learn(w);
  const v1 = await liveSkill(w, sub.id);
  const recipe = await recipeOf(w, v1.id);
  assert.ok(!("repeat" in recipe), "an old recipe has no repeat key");
  assert.equal(canonicalJson(zRecipe.parse(recipe)), canonicalJson(recipe), "the schema keeps an old recipe byte-equal");
  assert.equal(expandRepeat(recipe as Recipe, 5), recipe.steps, "expanding a recipe with no loop returns the same recipe");
  const sent0 = sentCount(w);
  const run = (await runSkill(w, sub.id, WA))!;
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 1);
  const rows = (await w.db.owner.select().from(runSteps).where(eq(runSteps.runId, run.id))).map((r) => r.stepId).sort();
  assert.deepEqual(rows, ["s01", "s02", "s03", "s04"], "the same step ids as before");
});

scenario("no-acts-while-gate-held-in-prefix", {}, async (w) => {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA, undefined, true, true);
  const acts = w.ext.acts.filter((a) => a.runId === id && a.op !== "OPEN");
  assert.equal(acts.length, 0, "a held run plays no saved step");
  assert.equal((await extOf(w, id)).played, 0);
  await w.ext.control("resume");
  await w.idle();
  let ex = await extOf(w, id);
  for (let i = 0; i < 100 && ex.played < ex.prefixSteps.length; i++) { await w.idle(); await runOf(w, id); ex = await extOf(w, id); }
  assert.equal(ex.played, ex.prefixSteps.length, "after resume all the saved steps before the Send play");
});
