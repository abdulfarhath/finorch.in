/**
 * Lane rules #9 bench: the owner's failure rules per skill. A saved skill (approved, signed, with rules.json) is replayed;
 * the page after a step shows the owner's text, and the run ends cleanly by the rule. Rows (each fails without its fix):
 *   failure-rule-stops-with-outcome, failure-rule-no-repair.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { eq, runSteps, runTrail, runs, skills, withUser, loadVerifiedSkill, writeSkillVersion, approveAndSign } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { ytPage } from "../../../../simulator/src/fixtures/index";
import { lastCard, runSkill, savedSubagent, ytOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const YT = "play husn song on youtube";
const RULES = { v: 1, failure: [{ id: "f1", when: { text: "No records found" }, outcome: "nothing to download" }], check: [] };

/** The saved skill gets a new approved, signed version that carries the owner's rules (rules.json is covered by R8). */
const withRules = (w: World, subagentId: string) => w.as(() => withUser(appDb(), w.user.id, async (tx) => {
  const [live] = (await tx.select().from(skills).where(eq(skills.subagentId, subagentId))).sort((x, y) => y.version - x.version);
  const r = await loadVerifiedSkill(tx, live!.id);
  const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId, files: { "recipe.json": r.recipe, "fieldmap.json": r.fieldmap, "gates.json": r.gates, "rules.json": RULES } as never });
  await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
}));

/** youtube.test after the learning run: the results page also shows `note` (`replace`: and nothing else of the results). */
function resultsShow(w: World, note: string, replace: boolean) {
  w.browser.serve("youtube.test", ({ url }) => {
    if (url.pathname !== "/results") return ytPage(w.yt, url.pathname + url.search);
    if (replace) return { html: `<!doctype html><html><body><main><h1>Search results</h1><h2>${note}</h2><a href="/" aria-label="Back home">Back home</a></main></body></html>` };
    const p = ytPage(w.yt, url.pathname + url.search);
    return { ...p, html: p.html.replace("<main>", `<main><h2>${note}</h2>`) };
  });
}

async function learned(w: World) {
  await ytOrder(w, YT, { save: "play a song" });
  const sub = await savedSubagent(w);
  await withRules(w, sub.id);
  return sub;
}
const steps = async (w: World, runId: string) => w.db.owner.select({ stepId: runSteps.stepId, ok: runSteps.ok }).from(runSteps).where(eq(runSteps.runId, runId));

scenario("failure-rule-stops-with-outcome", {}, async (w) => {
  const sub = await learned(w);
  resultsShow(w, "No records found", false); // the results page is the expected one, and it shows the owner's text too
  const acts0 = w.ext.acts.length;
  const log1 = w.model.log.length;
  const run = (await runSkill(w, sub.id, YT))!;
  await w.idle();
  // The brain must not say "done" under a stop: no brain (chat) request after the run, and no assistant text sentence.
  assert.deepEqual(w.model.log.slice(log1).filter((r) => r.purpose === "chat").map((r) => r.purpose), [], "no brain sentence for a rule stop");
  const [row] = await w.db.owner.select().from(runs).where(eq(runs.id, run.id));
  assert.equal(row!.status, "done", "a clean end");
  assert.equal(row!.outcome, "nothing to download", "the owner's outcome");
  assert.deepEqual(row!.loopState?.ruleEnd, { id: "f1", outcome: "nothing to download" });
  const card = await lastCard(w, "result");
  assert.match(String(card?.data.summary), /nothing to download/, "the result card says the outcome");
  assert.doesNotMatch(String(card?.data.summary), /all saved steps done/);
  const okSteps = (await steps(w, run.id)).filter((x) => x.ok).length;
  const counted = Object.values((card?.data as { facts?: { stepsByMethod?: Record<string, number> } }).facts?.stepsByMethod ?? {}).reduce((a, b) => a + b, 0);
  assert.equal(counted, okSteps, "the result card counts the step that led to the stop");
  const trail = await w.db.owner.select().from(runTrail).where(eq(runTrail.runId, run.id));
  assert.ok(trail.some((t) => t.action === "RULE_END" && t.outcome === "rule_stop" && t.repairNote === "stopped: nothing to download"), "the trail shows the rule stop");
  assert.ok(!w.ext.tab!.url.includes("/watch"), "the steps after the stop were not done");
  assert.ok(!w.ext.acts.slice(acts0).some((a) => a.op === "CLICK"), "no click after the stop (the video was not played)");
  assert.ok((await steps(w, run.id)).filter((s) => s.ok).length < 3, "the remaining steps are not done");
});

scenario("failure-rule-no-repair", {}, async (w) => {
  const sub = await learned(w);
  resultsShow(w, "No records found", true); // the page the step leads to is not the expected one: without the rule the self-heal asks the model
  const log0 = w.model.log.length;
  const cards0 = (await w.human.cards()).length;
  const run = (await runSkill(w, sub.id, YT))!;
  const [row] = await w.db.owner.select().from(runs).where(eq(runs.id, run.id));
  assert.equal(row!.status, "done", "ended by the rule: not needs_repair, not waiting_human");
  assert.equal(row!.outcome, "nothing to download");
  assert.equal(row!.loopState?.needsRepair, undefined, "nothing needs repair");
  const asked = w.model.log.slice(log0).filter((r) => r.tool === "explore_act" || r.purpose === "repair" || r.purpose === "explore");
  assert.deepEqual(asked.map((r) => `${r.purpose}/${r.tool}`), [], "no heal, repair or explore model request");
  const cards = (await w.human.cards()).slice(cards0);
  assert.ok(!cards.some((c) => c.t === "your_turn" || c.t === "error"), "no hand-over card, no error card");
  assert.ok(cards.some((c) => c.t === "result"), "the result card");
});
