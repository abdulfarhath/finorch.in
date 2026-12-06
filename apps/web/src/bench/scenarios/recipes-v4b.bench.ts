/**
 * CORE2-3 follow-ups (lane core2-3b): every saved skill is a parameterised format 4 recipe. An old format 3 skill
 * becomes format 4 on its first full replay; a self-heal asks the AI once per step miss (RC-8); code's own search
 * before a row click cannot loop until the act limit; the Recorder import / demo path saves format 4.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { approveAndSign, eq, loadVerifiedSkill, newOrderChat, skills, withUser, writeSkillVersion } from "@orchesh/db";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { appDb } from "@/lib/db";
import { startDemoRun } from "@/lib/engine/api";
import { stepsToDraft } from "@/lib/engine/demo";
import { userSession } from "@/lib/orchestrator-chat";
import { scopeRunValues } from "@/lib/start-values";
import { versionFiles } from "@/lib/skill-pages";
import { q } from "../harness/checks";
import { approveSend, lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { whatsappScript } from "../harness/explorer-policy";

const WA = "message chinnu saying hi on whatsapp";

async function liveRecipe(w: Parameters<typeof q>[0], subagentId: string) {
  const [k] = await q<{ id: string; version: number; status: string }>(w, `select id, version, status from skills where subagent_id = '${subagentId}' order by version desc limit 1`);
  const sk = await withUser(appDb(), w.user.id, (tx) => loadVerifiedSkill(tx, k!.id));
  return { ...k!, recipe: sk.recipe, fieldmap: sk.fieldmap, gates: sk.gates };
}

scenario("recipes:self-heal-one-look-then-user", { invariants: false }, async (w) => {
  // RC-8: a step miss gets ONE AI look; a look that does not work goes to the user, not two more model calls.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ explore_act: () => ({ op: "CLICK", target_id: 9999, reason: "the search box" }) });
  const asked = w.model.log.length;
  const run = await runSkill(w, sub.id, WA);
  const looks = w.model.log.slice(asked).filter((r) => r.tool === "explore_act" || r.tool === "act");
  assert.equal(looks.length, 1, `one self-heal look per step miss, got ${looks.length}`);
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.notEqual(end.status, "done", "the step went to the user");
});

scenario("recipes:old-format3-skill-upgrades-on-replay", { invariants: false, world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // A skill saved before CORE2-3 (format 3: page signatures, literal labels, no start, no params). Its first full
  // replay writes format 4 as the next version, signed like a self-heal; the old version stays.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const [train] = await q<{ ls: { training: { steps: RecipeStep[] } } }>(w, `select loop_state as ls from runs where mode = 'training' and user_id = '${w.user.id}' order by created_at desc limit 1`);
  const literal = (x: unknown) => JSON.parse(JSON.stringify(x).replaceAll("{contact}", "chinnu").replaceAll("{message}", "hi")) as RecipeStep[];
  const steps = literal(train!.ls.training.steps);
  const now = await liveRecipe(w, sub.id);
  const old: Recipe = { name: now.recipe.name, domains: now.recipe.domains, steps, questions: [] };
  const pageOfStep = new Map(steps.map((s) => [s.id, s.page]));
  const gates = now.gates.map((g) => ({ ...g, where: { ...g.where, page: pageOfStep.get(g.where.step_id) ?? g.where.page } }));
  await withUser(appDb(), w.user.id, async (tx) => {
    const v = await writeSkillVersion(tx, { userId: w.user.id, subagentId: sub.id, files: { "recipe.json": old, "fieldmap.json": now.fieldmap, "gates.json": gates } });
    await approveAndSign(tx, { skillId: v.id, userId: w.user.id });
  });
  const v3 = await liveRecipe(w, sub.id);
  assert.equal(v3.recipe.format, undefined, "the live version is format 3");

  const run = await runSkill(w, sub.id, WA, { approve: true });
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.equal(end.status, "done", "the format 3 replay did every step");
  const v4 = await liveRecipe(w, sub.id);
  assert.equal(v4.version, v3.version + 1, "a new version was written");
  assert.equal(v4.status, "approved", "signed by code like a self-heal");
  assert.equal(v4.recipe.format, 4);
  assert.ok(v4.recipe.start?.url, "it has a start page");
  assert.deepEqual(v4.recipe.params?.map((p) => p.name).sort(), ["contact", "message"]);
  assert.ok(!JSON.stringify(v4.recipe).includes("chinnu"), "no value in the upgraded recipe");
  const [kept] = await q<{ n: number }>(w, `select count(*)::int as n from skills where subagent_id = '${sub.id}' and version = ${v3.version}`);
  assert.equal(kept!.n, 1, "the old version is kept");

  // The upgraded skill now works for another contact.
  const before = w.opened().length;
  await runSkill(w, sub.id, "message husn saying hello on whatsapp", { approve: true });
  assert.deepEqual(w.opened().slice(before), ["husn"]);
});

scenario("whatsapp:search-that-does-not-stick-no-loop", { invariants: false, world: { wa: { deadSearch: true }, explorer: { wa: whatsappScript({ skipSearch: true }) } } }, async (w) => {
  // Code types the contact in the search box before a row click. The box takes nothing: that search must not be
  // typed again and again until the 60-act limit (it skipped the loop guard).
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  if (run.status === "ready_to_submit") await approveSend(w);
  const acts = w.ext.acts.filter((a) => a.runId === run.id);
  const searches = acts.filter((a) => a.op === "TYPE" && a.label === "Search");
  assert.ok(searches.length <= 2, `the search was typed ${searches.length} times`);
  assert.ok(acts.length < 30, `the learning run sent ${acts.length} acts`);
  assert.deepEqual(w.opened(), ["chinnu"], "after one search that did not stick, the row click goes on");
});

scenario("recipes:import-saves-format-4", { invariants: false }, async (w) => {
  // The Recorder import / demo end (stepsToDraft -> writeDraft): the draft is format 4 like a learning run's.
  const steps: RecipeStep[] = [
    { id: "s01", intent: "type in Search", page: "1111111111111111", op: "TYPE", target: { role: "textbox", label: ["Search"] }, value: "session.contact", expect: { state: "filled", no_field_error: true }, gate: null, by: "you" },
    { id: "s02", intent: "open the chat", page: "1111111111111111", op: "CLICK", target: { role: "button", label: ["Open"] }, expect: {}, gate: null, by: "you" },
  ];
  const runId = await w.as(() => withUser(appDb(), w.user.id, async (tx) => {
    await newOrderChat(tx, { userId: w.user.id });
    const session = await userSession(tx, w.user.id);
    const { runId } = await startDemoRun(tx, w.user as never, { sessionId: session.id, goal: "Imported", startUrl: "https://whatsapp.test/" });
    await scopeRunValues(tx, { sessionId: session.id, runId, keepRunId: null });
    await stepsToDraft(tx, w.user.id, runId, { steps, domains: ["whatsapp.test"], name: "imported", keepBy: true });
    return runId;
  }));
  const [run] = await q<{ skill_id: string }>(w, `select skill_id from runs where id = '${runId}'`);
  const draftId = run!.skill_id;
  const sk = await withUser(appDb(), w.user.id, async (tx) => {
    const [row] = await tx.select().from(skills).where(eq(skills.id, draftId));
    return versionFiles(tx, row!);
  });
  assert.equal(sk?.recipe.format, 4);
  assert.equal(sk?.recipe.start?.url, "https://whatsapp.test/");
  assert.deepEqual(sk?.recipe.params?.map((p) => p.name), ["contact"]);
});
