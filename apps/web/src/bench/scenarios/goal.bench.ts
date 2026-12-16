/**
 * D-goal1 bench (owner 16 Dec, "3. Two-part skills"): a saved skill stores its goal (goal.json: kind, value names, a site-free
 * outline) apart from the site way (recipe.json), so a new site learns only the second part. Rows (each fails without the change):
 *   learning-save-writes-goal-json, new-site-learns-with-the-goal-outline, goal-less-skill-still-replays-and-lends-its-goal,
 *   goal-json-is-signed-and-checked.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { and, approveAndSign, eq, loadVerifiedSkill, rules, runs, skillFiles, skills, SkillIntegrityError, subagents, withUser, writeSkillVersion } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { GOAL_HINT_HEADING, goalHintFor } from "@/lib/skills/goal";
import { waPage, waWorld } from "../../../../simulator/src/fixtures/index";
import { approveSend, lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const SIGNAL = "message chinnu saying hi on signal";

const live = (w: World, subagentId: string) => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
  const [row] = await tx.select({ id: skills.id }).from(skills).where(and(eq(skills.subagentId, subagentId), eq(skills.status, "approved"))).limit(1);
  return loadVerifiedSkill(tx, row!.id);
}));

async function learnWa(w: World) {
  await waOrder(w, WA, { save: "Chat message sending" });
  return savedSubagent(w);
}

scenario("learning-save-writes-goal-json", {}, async (w) => {
  const sub = await learnWa(w);
  const v = await live(w, sub.id);
  assert.ok(v.goal, "the saved version has a goal.json");
  assert.equal(v.goal.kind, "send_message", "the kind is the order's action");
  assert.ok(v.goal.params.includes("session.contact") && v.goal.params.includes("session.message"), `value names: ${v.goal.params.join(", ")}`);
  const text = JSON.stringify(v.goal).toLowerCase();
  assert.ok(!text.includes("whatsapp") && !text.includes("chinnu") && !/"hi"|\bhi\b/.test(text), `site-free and value-free: ${text}`);
  assert.deepEqual(v.recipe.domains, ["whatsapp.test"], "the site way stays in recipe.json");
  const paths = (await w.db.owner.select({ path: skillFiles.path }).from(skillFiles).where(eq(skillFiles.skillId, v.skill.id))).map((r) => r.path).sort();
  assert.deepEqual(paths, ["fieldmap.json", "gates.json", "goal.json", "recipe.json"]);
});

scenario("new-site-learns-with-the-goal-outline", {}, async (w) => {
  const wa = await learnWa(w);
  const goal = (await live(w, wa.id)).goal!;
  // A second chat site (same page shape, its own state) the owner already allowed; no skill works on it.
  const sig = waWorld();
  w.browser.serve("signal.org", () => ({ html: waPage(sig) }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: "signal.org", action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  await w.human.newChat();
  const before = w.model.log.length;
  // [Learn new] on signal.org (teach_start, as the chat's learn button sends it): the order's action rides along (D-rev28).
  await w.human.action({ type: "teach_start", mode: "training", taskText: SIGNAL, startUrl: "https://signal.org/", orderAction: "send_message" });
  const run = (await lastRun(w))!;
  assert.equal(run.mode, "training", "a learning run on the new site (no saved way there)");
  assert.equal(run.loopState.training?.goalFrom?.id, goal.id, "the run learns a new site way of the saved goal");
  assert.equal(run.loopState.training?.goalFrom?.subagentId, wa.id);
  const explore = w.model.log.slice(before).filter((r) => r.purpose === "explore" && r.text.includes("Guide from the user"));
  assert.ok(explore.length, "the explorer was asked");
  assert.ok(explore[0]!.text.includes(GOAL_HINT_HEADING), "the explorer reads the labelled outline");
  assert.match(explore[0]!.text, /find the search box and enter session\.contact/);
  assert.doesNotMatch(explore[0]!.text.split(GOAL_HINT_HEADING)[1]!.split("</guide>")[0]!, /whatsapp/i, "the hint names no other site");
  await approveSend(w);
  await w.human.save("Signal message");
  const sub2 = await savedSubagent(w);
  assert.notEqual(sub2.id, wa.id, "a new skill: the site way of signal.org");
  const v2 = await live(w, sub2.id);
  assert.deepEqual(v2.recipe.domains, ["signal.org"]);
  assert.equal(v2.goal?.id, goal.id, "same goal id: two site ways of one goal");
  assert.equal(v2.goal?.kind, "send_message");
  // The WhatsApp skill is untouched and still the one for WhatsApp.
  assert.equal((await live(w, wa.id)).goal?.id, goal.id);
  // A third site of the same goal gets the hint too; the two saved hosts do not (their own way exists).
  const hint = (host: string) => w.as(() => withUser(appDb(), w.user.id, (tx) => goalHintFor(tx, { action: "send_message", host, order: WA })));
  assert.equal((await hint("chat3.test"))?.goal.id, goal.id);
  assert.equal(await hint("signal.org"), null);
  assert.equal(await hint("whatsapp.test"), null);
});

scenario("goal-less-skill-still-replays-and-lends-its-goal", {}, async (w) => {
  const sub = await learnWa(w);
  const v = await live(w, sub.id);
  const waRun = (await lastRun(w))!;
  // A skill saved before goals existed: its own subagent, files with no goal.json (none to inherit), signed.
  const bare = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const [s] = await tx.insert(subagents).values({ userId: w.user.id, agentId: sub.agentId, name: "Old message skill", slug: "old-message-skill" }).returning({ id: subagents.id });
    const d = await writeSkillVersion(tx, { userId: w.user.id, subagentId: s!.id, files: { "recipe.json": { ...v.recipe, domains: ["oldchat.test"] }, "fieldmap.json": v.fieldmap, "gates.json": v.gates } });
    const signed = await approveAndSign(tx, { skillId: d.id, userId: w.user.id });
    return { id: s!.id, skillId: signed.id };
  }));
  // Its runs kept their order's action (D-rev28), as every run since then does.
  await w.db.owner.insert(runs).values({ userId: w.user.id, sessionId: waRun.sessionId, skillId: bare.skillId, loopState: { orderAction: "send_message" } });
  const oldV = await live(w, bare.id);
  assert.equal(oldV.goal, undefined, "a goal-less version verifies and loads (nothing is written for it)");
  // The saved skill still replays by its [run] button: goals change no replay path.
  const r = await runSkill(w, sub.id, WA, { approve: true });
  assert.ok(r && r.mode !== "training" && r.skillId === v.skill.id, "the saved skill replays its own version");
  // The goal-less skill lends a goal derived in memory (id = its subagent id), when it is the only goal of the kind.
  const only = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    await tx.update(subagents).set({ mergedInto: bare.id }).where(eq(subagents.id, sub.id)); // the goal-less one alone in the list
    const g = await goalHintFor(tx, { action: "send_message", host: "chat3.test", order: WA });
    await tx.update(subagents).set({ mergedInto: null }).where(eq(subagents.id, sub.id));
    return g;
  }));
  assert.equal(only?.subagentId, bare.id);
  assert.equal(only?.goal.id, bare.id, "a goal-less skill lends its goal under its own skill id");
  assert.equal(only?.goal.kind, "send_message");
});

scenario("goal-json-is-signed-and-checked", {}, async (w) => {
  const sub = await learnWa(w);
  const v = await live(w, sub.id);
  const write = (goal: unknown) => w.as(() => withUser(appDb(), w.user.id, (tx) => tx.transaction((sp) =>
    writeSkillVersion(sp, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": v.recipe, "fieldmap.json": v.fieldmap, "gates.json": v.gates, "goal.json": goal } }))));
  await assert.rejects(write({ ...v.goal, outline: ["open whatsapp and send"] }), SkillIntegrityError, "a goal naming the recipe's own site is refused");
  await assert.rejects(write({ ...v.goal, outline: ["type \"hi\" and press send"] }), SkillIntegrityError, "a value in the outline is refused");
  await assert.rejects(write({ ...v.goal, params: [...v.goal!.params, "session.amount"] }), SkillIntegrityError, "a value name the recipe does not take");
  // A repair-like version with no goal.json passed inherits the goal (one subagent = one goal), signed with it.
  const next = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    const d = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": v.recipe, "fieldmap.json": v.fieldmap, "gates.json": v.gates } });
    return approveAndSign(tx, { skillId: d.id, userId: w.user.id });
  }));
  const v2 = await live(w, sub.id);
  assert.equal(v2.skill.id, next.id);
  assert.equal(v2.goal?.id, v.goal!.id, "the next version keeps the goal");
});
