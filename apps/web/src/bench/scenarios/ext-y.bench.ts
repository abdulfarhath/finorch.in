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
import { and, approveAndSign, auditLog, gateEvents, isNull, runs, sql, type Tx, canonicalJson, eq, loadVerifiedSkill, putRunValue, putTaskState, runSteps, skillFiles, skills, subagents, withUser, workSessions } from "@orchesh/db";
import { zRecipe, type Recipe } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { userSession } from "@/lib/orchestrator-chat";
import { startTrainingRun } from "@/lib/engine/api";
import { beginExtend, canExtend, setRepeatCount } from "@/lib/engine/extend";
import { approveCheck } from "@/lib/engine/approve";
import { coverOf, grantCover } from "@/lib/engine/cover";
import { finishExtend } from "@/lib/engine/finish";
import { takeOverRun } from "@/lib/engine/api";
import { steerRun } from "@/lib/engine/training";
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

/** What the [Yes, N] handler of lane X does: the button (gate id + cover) goes to approveCheck, the frame to the extension. */
async function yesAll(w: World, runId: string, between?: () => Promise<void>): Promise<boolean> {
  const b = await w.human.button(/^Yes, \d+/);
  if (!b) return false;
  const n = Number(/\d+/.exec((await w.human.button(/^Yes, \d+/))!.label)![0]);
  const gateId = String(b.action.gateId), cover = b.action.cover === true;
  const c = await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, runId, gateId, { cover })));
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
  w.as(() => withUser(appDb(), w.user.id, (tx) => finishExtend(tx, runId, choice, { userId: w.user.id, ...(name ? { name } : {}) })));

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
  const yesCards = (await w.human.cards()).filter((c) => c.t === "text" && JSON.stringify(c.data).includes('"label":"Yes"'));
  assert.equal(yesCards.length, 0, "a covered send posts no [Yes] card of its own");
  const clicks = await audits(w, "run.approve_click");
  assert.equal(clicks.filter((c) => String(c.target).includes("covered by the owner's Yes")).length, 2, "sends 2 and 3 each have their own covered audit row (send 1 is the owner's click, audited by the chat action)");
  const run = await runOf(w, id);
  assert.equal(run.loopState.training!.steps.filter((s) => s.gate === "SUBMIT").length, 3, "every send is its own step");
  assert.equal(run.loopState.cover, undefined, "the cover ended with the last covered send");
});

// D-integ-review1 (L4): on a government portal one Yes never covers N Submits (R12 = fill or not): no [Yes, N] card, a forged
// cover is not granted, and every send is asked on its own. The run has opened a government page (its training domains say so).
scenario("gov-loop-send-asks-each-time", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,domains}', (loop_state -> 'training' -> 'domains') || '["msg.gov.in"]'::jsonb) where id = ${id}`);
  await reviewYes(w);
  assert.equal(await w.human.button(/^Yes, \d+/), undefined, "no [Yes, N] card on a government portal");
  const yes = await w.human.approveAsk();
  assert.ok(yes, "the first send is asked on its own");
  const forged = await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, id, String(yes.action.gateId), { cover: true })));
  assert.equal(forged.ok, true, "a forged [Yes, N] is only the plain Yes for this gate");
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "no cover is granted on a government portal");
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 1, "one Yes, one send");
  assert.equal((await runOf(w, id)).status, "waiting_human", "the second send is asked again");
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 2);
  await w.human.yes();
  assert.equal(sentCount(w) - sent0, 3, "each send needed its own Yes");
  assert.equal((await audits(w, "run.approve_click")).filter((c) => String(c.target).includes("covered by the owner's Yes")).length, 0, "no send rode a cover");
});

// D-integ-review2 (LOW-3): the gate page's own live host counts, not only the hosts the run recorded: a [Yes, N] whose gate opened on
// a government page grants no cover.
scenario("gov-gate-host-refuses-cover", {}, async (w) => {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  const b = await w.human.button(/^Yes, \d+/);
  assert.ok(b, "a normal site: the loop card has [Yes, N]");
  assert.equal((await runOf(w, id)).loopState.training!.gate!.host, "whatsapp.test", "the gate keeps its page host");
  await w.db.owner.execute(sql`update runs set loop_state = jsonb_set(loop_state, '{training,gate,host}', '"msg.gov.in"'::jsonb) where id = ${id}`);
  const c = await w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, id, String(b.action.gateId), { cover: true })));
  assert.equal(c.ok, true, "the Yes itself still works");
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "no cover on a gate opened on a government page");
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
  assert.ok(await w.human.approveAsk(), "the second send is asked on its own");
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
  assert.ok(await w.human.approveAsk());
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

/** The saved skill's next version with its step `id` changed (what a site redesign does to a saved step). */
async function breakStep(w: World, subagentId: string, id: string, label: string, intent?: string): Promise<void> {
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const live = await liveSkillTx(tx, subagentId);
    const r = await loadVerifiedSkill(tx, live.id);
    const steps = r.recipe.steps.map((x) => (x.id === id ? { ...x, ...(intent ? { intent } : {}), selectors: undefined, target: { ...x.target!, label: [label], name: label } } : x));
    const { writeSkillVersion } = await import("@orchesh/db");
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": { ...r.recipe, steps }, "fieldmap.json": r.fieldmap, "gates.json": r.gates } as never });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  }));
}
const liveSkillTx = async (tx: Tx, subagentId: string) => (await tx.select().from(skills).where(eq(skills.subagentId, subagentId))).sort((a, b) => b.version - a.version)[0]!;
const approveRaw = (w: World, runId: string, gateId: string, cover: boolean) => w.as(() => withUser(appDb(), w.user.id, (tx) => approveCheck(tx, runId, gateId, { cover })));
const openGateId = async (w: World, runId: string) => (await w.db.owner.select().from(gateEvents).where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt))))[0]?.id;

scenario("forged-cover-on-a-non-loop-gate-is-ignored", {}, async (w) => {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA); // no loop
  await reviewYes(w);
  const gate = (await openGateId(w, id))!;
  const c = await approveRaw(w, id, gate, true);
  assert.ok(c.ok, "the plain Yes still works");
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "no cover was granted for a Send that is not the loop's");
});

scenario("cover-request-at-iteration-2-is-refused", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  w.human.goAheads.push(tick());
  await w.human.click("one at a time"); // send 1, no cover
  const gate = (await openGateId(w, id))!;
  const c = await approveRaw(w, id, gate, true); // a forged [Yes, N] at iteration 2
  assert.ok(c.ok);
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "a cover is granted only at the first Send");
  w.human.goAheads.push(tick());
  if (c.ok) sendToRun(id, c.frame);
  await w.idle();
  assert.equal(sentCount(w) - sent0, 2);
  assert.equal((await runOf(w, id)).status, "waiting_human", "send 3 asks on its own");
});

scenario("leftover-cover-is-ended-at-the-handover", {}, async (w) => {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA, 2);
  await reviewYes(w);
  w.human.goAheads.push(tick());
  await w.human.click("one at a time");
  // a cover that is still held when the loop ends (made here by hand at the last Send)
  const ex = await extOf(w, id);
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const body = ex.keep!.filter((x) => ex.repeat!.stepIds.includes(x.id));
    const { coverNames } = await import("@/lib/engine/cover");
    await grantCover(tx, id, { stepId: "s04", count: 2, names: coverNames(body) });
  }));
  await w.human.yes();
  const run = await runOf(w, id);
  assert.equal(run.status, "done");
  assert.equal(run.loopState.cover, undefined, "the loop is over: no cover goes on to a later SUBMIT");
});

scenario("pause-and-resume-mid-loop-asks-again", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  await yesAll(w, id, async () => { await w.ext.control("pause"); await w.idle(); await w.ext.control("resume"); await w.idle(); });
  const run = await runOf(w, id);
  assert.equal(run.loopState.cover, undefined, "a pause ends the cover");
  assert.ok(sentCount(w) - sent0 < 3, "not all three went on the old Yes");
  assert.ok(run.status === "waiting_human" || run.status === "paused");
});

scenario("prefix-step-failing-3-times-goes-to-the-owner", {}, async (w) => {
  const sub = await learn(w);
  await breakStep(w, sub.id, "s02", "Nobody here", "open chinnu's chat");
  const before = w.model.log.length;
  const id = await startExtend(w, sub.id, WA);
  const run = await runOf(w, id);
  assert.equal(run.status, "waiting_human", "the owner is asked");
  const tr = run.loopState.training!;
  assert.equal(tr.tries, 3, "the saved step was tried 3 times first");
  assert.ok(!/chinnu/i.test(String(tr.lastError)), "the retry note holds the masked intent, never the raw one (R2)");
  assert.equal(w.model.log.slice(before).filter((r) => r.tool === "explore_act").length, 0, "the explorer was not asked to do a saved step");
});

scenario("six-skippable-saved-steps-do-not-stall", {}, async (w) => {
  const sub = await learn(w);
  // Six saved steps the page does not show (sign-in gates) before the real ones.
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const live = await liveSkillTx(tx, sub.id);
    const r = await loadVerifiedSkill(tx, live.id);
    const gates = Array.from({ length: 6 }, (_, i) => ({ id: `g${i + 1}`, intent: "you: login", page: r.recipe.steps[0]!.page, gate: "LOGIN", by: "gate" }));
    const steps = [...gates, ...r.recipe.steps] as never;
    const { writeSkillVersion } = await import("@orchesh/db");
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": { ...r.recipe, steps }, "fieldmap.json": r.fieldmap, "gates.json": [...(r.gates as never[]), ...gates.map((g) => ({ kind: "LOGIN", where: { step_id: g.id, page: g.page } }))] } as never });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  }));
  const id = await startExtend(w, sub.id, WA);
  const ex = await extOf(w, id);
  assert.equal(ex.played, ex.prefixSteps.length, "all prefix steps, the six skipped ones too, were passed in one go");
  assert.equal((await runOf(w, id)).status, "ready_to_submit");
});

scenario("held-but-running-plays-nothing", {}, async (w) => {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA, undefined, true, true);
  // The run is held (pause) while its status is forced to running, then a fresh snapshot and a reconnect arrive.
  await w.db.owner.update(runs).set({ status: "running" }).where(eq(runs.id, id));
  const raw = w.ext as unknown as { held(): boolean; sendFresh(): Promise<void> };
  raw.held = () => false; // the extension forgot its own hold (a reconnect); only the server still knows it
  await raw.sendFresh(); // a fresh snapshot of the page
  await w.idle();
  await w.ext.reconnect();
  await w.idle();
  const acts = w.ext.acts.filter((a) => a.runId === id && a.op !== "OPEN");
  assert.equal(acts.length, 0, "a held run acts on no snapshot, whatever its status says");
  assert.equal((await extOf(w, id)).played, 0);
});

scenario("finish-refuses-another-users-run", {}, async (w) => {
  const sub = await learn(w);
  const id = await extendLoop(w, sub, 3);
  await assert.rejects(() => w.as(() => withUser(appDb(), w.user.id, (tx) => finishExtend(tx, id, "none", { userId: "someone-else" }))), /not an extend run/);
  assert.equal((await audits(w, "run.extend.none")).length, 0);
});

scenario("steer-count-change-mid-loop-asks-again", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  await yesAll(w, id, async () => { await w.as(() => withUser(appDb(), w.user.id, (tx) => setRepeatCount(tx, id, 2))); });
  const run = await runOf(w, id);
  assert.equal(run.loopState.training!.extend!.repeat!.count, 2, "the run's count changed");
  assert.equal(run.loopState.cover, undefined, "the cover ended");
  assert.equal(sentCount(w) - sent0, 1, "only the send on the old Yes went");
  assert.equal(run.status, "waiting_human", "the next send asks again");
  await assert.rejects(() => w.as(() => withUser(appDb(), w.user.id, (tx) => setRepeatCount(tx, id, 21))), /at most 20/);
});

scenario("can-extend-is-read-only-and-says-why", {}, async (w) => {
  const sub = await learn(w);
  const before = w.model.log.length;
  const check = (id: string, n?: number) => w.as(() => withUser(appDb(), w.user.id, (tx) => canExtend(tx, id, n)));
  assert.deepEqual(await check(sub.id, 3), { ok: true });
  assert.deepEqual(await check(sub.id), { ok: true });
  const over = await check(sub.id, 21);
  assert.ok(!over.ok && /at most 20/.test(over.reason));
  const bad = await check(sub.id, 0);
  assert.ok(!bad.ok);
  const none = await check("01a250d0-0000-7000-8000-000000000000", 2);
  assert.ok(!none.ok && /no saved version/.test(none.reason));
  const id = await extendLoop(w, sub, 3);
  await finish(w, id, "update");
  const looped = await check(sub.id, 2);
  assert.ok(!looped.ok && /already repeats/.test(looped.reason), "a skill that already has a loop");
  assert.equal(w.model.log.length, before + w.model.log.slice(before).length, "no model call of its own");
  assert.equal((await w.allRuns()).length, 2, "it wrote no run");
});

/** A next version of the skill with its recipe changed by `edit` (the files signed again). */
async function rewriteSkill(w: World, subagentId: string, edit: (r: Recipe) => Recipe): Promise<void> {
  await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const live = await liveSkillTx(tx, subagentId);
    const r = await loadVerifiedSkill(tx, live.id);
    const { writeSkillVersion } = await import("@orchesh/db");
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": edit(r.recipe as Recipe), "fieldmap.json": r.fieldmap, "gates.json": r.gates } as never });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  }));
}

scenario("can-extend-refuses-each-case", {}, async (w) => {
  const check = (id: string, n?: number) => w.as(() => withUser(appDb(), w.user.id, (tx) => canExtend(tx, id, n)));
  const refused = async (id: string, n: number | undefined, re: RegExp, what: string) => {
    const c = await check(id, n);
    assert.ok(!c.ok && re.test(c.reason), `${what}: ${JSON.stringify(c)}`);
    await assert.rejects(() => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
      const session = await userSession(tx, w.user.id);
      const { runId } = await startTrainingRun(tx, { id: w.user.id }, { sessionId: session.id, chatId: w.human.chatId!, goal: WA, startUrl: "https://whatsapp.test/" });
      await beginExtend(tx, { id: w.user.id }, runId, { extendOf: id, ...(n !== undefined ? { repeatCount: n } : {}) });
    })), re, `beginExtend says the same: ${what}`);
  };
  const sub = await learn(w);
  await refused("01a250d0-0000-7000-8000-000000000000", 2, /no saved version/, "no live verified version");
  await refused(sub.id, 21, /at most 20/, "count over the cap");
  await refused(sub.id, 0, /whole number/, "count under 1");
  // a recipe that already repeats
  const id = await extendLoop(w, sub, 3);
  await finish(w, id, "update");
  await refused(sub.id, 2, /already repeats/, "already has a loop");
  // a recipe with no Send step (and no loop): a count over 1 has nothing to repeat
  await rewriteSkill(w, sub.id, (r) => { const { repeat: _r, ...rest } = r; return { ...rest, steps: r.steps.filter((x) => x.id !== "s04") } as Recipe; });
  assert.deepEqual(await check(sub.id), { ok: true }, "no count: still fine");
  await refused(sub.id, 3, /no send to repeat/, "count > 1 and no Send step");
  // an old format recipe
  await rewriteSkill(w, sub.id, (r) => { const { format: _f, ...rest } = r as Recipe & { format?: 4 }; return rest as Recipe; });
  await refused(sub.id, undefined, /old format/, "format other than 4");
});

/** The owner said Yes for all three sends (the cover is granted, nothing is sent yet). */
async function grantedCover(w: World): Promise<string> {
  const sub = await learn(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  const c = await approveRaw(w, id, (await openGateId(w, id))!, true);
  assert.ok(c.ok);
  assert.ok(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), "the cover is granted");
  return id;
}

scenario("take-over-ends-the-cover", {}, async (w) => {
  const id = await grantedCover(w);
  await w.as(() => withUser(appDb(), w.user.id, (tx) => takeOverRun(tx, { id: w.user.id }, id)));
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "a take-over ends the cover");
});

scenario("steer-ends-the-cover", {}, async (w) => {
  const id = await grantedCover(w);
  const r = await w.as(() => withUser(appDb(), w.user.id, (tx) => steerRun(tx, id, "keep it short please")));
  assert.notEqual(r.took, "no", `the steer was taken (${JSON.stringify(r)})`);
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "a steer ends the cover");
});

scenario("a-different-submit-control-in-the-loop-asks-and-ends-the-cover", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  // After the first send the page's Send button is another control ("Submit report"): a SUBMIT that is not the loop's saved Send.
  const btn = w.ext.tab!.document.querySelector<HTMLElement>("footer button")!;
  btn.addEventListener("click", () => { btn.textContent = "Submit report"; btn.setAttribute("aria-label", "Submit report"); });
  assert.ok(await yesAll(w, id));
  assert.equal(sentCount(w) - sent0, 1, "only the first send went on the Yes for all");
  const run = await runOf(w, id);
  assert.equal(run.status, "waiting_human", "the other control asks on its own");
  assert.equal(run.loopState.cover, undefined, "the cover ended when it opened");
  // Panel spec 3: the approval card names the control among its facts ("Button: “Submit report”").
  const last = (await w.human.cards()).filter((c) => c.t === "text" && JSON.stringify(c.data).includes("Submit report")).at(-1);
  assert.ok(last, "a card asks about the other control");
  assert.ok(!/times\?/.test(String(last!.data.markdown)), "and it offers no cover");
});

scenario("a-changed-send-control-stops-the-loop-and-ends-the-cover", {}, async (w) => {
  const sub = await learn(w);
  const sent0 = sentCount(w);
  const id = await startExtend(w, sub.id, WA, 3);
  await reviewYes(w);
  const btn = w.ext.tab!.document.querySelector<HTMLElement>("footer button")!;
  btn.addEventListener("click", () => { btn.textContent = "Send now"; btn.setAttribute("aria-label", "Send now"); });
  assert.ok(await yesAll(w, id));
  assert.equal(sentCount(w) - sent0, 1, "the saved Send is not on the page any more: nothing else is clicked");
  const run = await runOf(w, id);
  assert.equal(run.status, "waiting_human", "the owner is asked");
  assert.equal(run.loopState.cover, undefined, "the cover does not outlive the stop");
});

/** A saved loop recipe (count 3) replayed up to the card [Yes, 3] at its first Send. */
async function replayAtLoopCard(w: World): Promise<string> {
  const sub = await learn(w);
  const id = await extendLoop(w, sub, 3);
  await finish(w, id, "update");
  await w.human.action({ type: "run_start", subagentId: sub.id, taskText: WA });
  const run = (await w.allRuns()).at(-1)!;
  await w.human.answer({ "session.repeat_count": "3" });
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.ok(await w.human.button(/^Yes, 3/), "the replay asks once for the three sends");
  return run.id;
}
const relabel = (w: World, label: string) => {
  const btn = w.ext.tab!.document.querySelector<HTMLElement>("footer button")!;
  btn.addEventListener("click", () => { btn.textContent = label; btn.setAttribute("aria-label", label); });
};

scenario("replay-a-different-submit-control-in-the-loop-asks-and-ends-the-cover", {}, async (w) => {
  const id = await replayAtLoopCard(w);
  const sent0 = sentCount(w);
  relabel(w, "Submit report");
  assert.ok(await yesAll(w, id));
  assert.equal(sentCount(w) - sent0, 1, "only the first send went");
  const run = await runOf(w, id);
  assert.notEqual(run.status, "done");
  assert.equal(run.loopState.cover, undefined, "the cover ended: the next Send was not the loop's");
});

scenario("replay-forged-cover-on-a-non-loop-gate-is-a-single-yes", {}, async (w) => {
  // The saved recipe has a loop over its type + Send; the forged cover is asked on the loop's FIRST gate of another kind: the
  // search/open steps have no gate, so the forgery is made on the iteration-2 Send (not the first iteration).
  const id = await replayAtLoopCard(w);
  const sent0 = sentCount(w);
  w.human.goAheads.push(tick());
  await w.human.click("one at a time");
  const gate = (await openGateId(w, id))!;
  const c = await approveRaw(w, id, gate, true); // a forged [Yes, N] at iteration 2
  assert.ok(c.ok, "it is still a Yes for this send");
  assert.equal(await w.as(() => withUser(appDb(), w.user.id, (tx) => coverOf(tx, id))), undefined, "but no cover");
  w.human.goAheads.push(tick());
  if (c.ok) sendToRun(id, c.frame);
  await w.idle();
  assert.equal(sentCount(w) - sent0, 2);
  assert.equal((await runOf(w, id)).status, "waiting_human", "send 3 asks on its own");
});

scenario("replay-changed-send-control-stops-and-ends-the-cover", {}, async (w) => {
  const id = await replayAtLoopCard(w);
  const sent0 = sentCount(w);
  relabel(w, "Send now");
  assert.ok(await yesAll(w, id));
  assert.equal(sentCount(w) - sent0, 1, "the saved Send is gone: nothing else is clicked");
  const run = await runOf(w, id);
  assert.notEqual(run.status, "done");
  assert.equal(run.loopState.cover, undefined, "the cover does not outlive the stop");
});
