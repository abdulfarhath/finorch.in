/**
 * Q7 (quality mode, owner decision 8 Dec 2026): bench rows for the quality layer. Quality mode is ON inside these rows
 * (the harness env keeps it OFF for every other bench, which pins today's behaviour); each row says what fails without its fix.
 * The model is the scripted transport: no paid API is called.
 */
import "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setQualityFirst } from "@/lib/policy";
import { lastRun, runSkill, savedSubagent, waOrder, ytOrder } from "../harness/flows";
import { decodePng } from "@/lib/ai/png";
import { MODEL_IDS } from "@/lib/ai/models";
import { verifyBlack } from "@orchesh/snapshot";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

/** A scenario with quality mode on (or off) for its body. */
export function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>, on = true): void {
  scenario(name, o, async (w, t) => {
    // QUALITY_PROOF=off runs every row with the switch OFF: each row must then fail (its "fails without the fix" proof).
    setQualityFirst(process.env.QUALITY_PROOF === "off" ? false : on);
    try { await fn(w, t); } finally { setQualityFirst(null); delete process.env.QUALITY_PAGE_MODEL; }
  });
}

const OPUS = MODEL_IDS.opus;
const SONNET = MODEL_IDS.sonnet;
const reqs = (w: World, tool: string) => w.model.byTool(tool);

q("models-map-opus-for-check-sonnet-for-pages", {}, async (w) => {
  await w.human.say(WA);
  const models = (tool: string) => [...new Set(reqs(w, tool).map((r) => r.model))];
  assert.deepEqual(models("explore_act"), [SONNET], "pages: Sonnet");
  assert.deepEqual(models("effect_check"), [OPUS], "checks: Opus");
  assert.deepEqual(models("brain_reply"), [OPUS], "the chat brain: Opus");
  assert.deepEqual(models("route_skill"), [OPUS], "skill route: Opus");
  assert.ok(reqs(w, "effect_check").length > 0, "the check ran");
  // The ONE switch: page reading on Opus.
  process.env.QUALITY_PAGE_MODEL = "opus";
  const from = w.model.log.length;
  await w.human.newChat();
  await w.human.say("message husn saying hello on whatsapp");
  assert.deepEqual([...new Set(w.model.log.slice(from).filter((r) => r.tool === "explore_act").map((r) => r.model))], [OPUS], "one switch: pages on Opus");
});

q("quality-off-restores-old-behaviour", {}, async (w) => {
  await w.human.say(WA);
  const names = new Set(w.model.log.map((r) => r.model));
  assert.ok([...names].every((m) => m.startsWith("bench-")), `only the bench models: ${[...names]}`);
  for (const t of ["task_plan", "effect_check", "replay_confirm"]) assert.equal(reqs(w, t).length, 0, `${t}: no call`);
  assert.ok(w.ext.framesIn.every((f) => !("shot_ids" in f.raw)), "no screenshot is asked for");
  assert.equal(w.model.log.filter((r) => r.images > 0).length, 0, "no image sent");
}, false);

q("plan-shown-and-updated", { world: { brainWords: undefined } }, async (w) => {
  const base = w.model.policy("brain_reply")!;
  w.model.use({ brain_reply: (req) => ({ ...(base(req) as object), steps: [] }) }); // the chat gave no plan
  w.model.use({ task_plan: () => ({ steps: ["Open WhatsApp", "Find the contact", "Type the message", "Check it shows in the chat"] }) });
  await w.human.say(WA);
  const run = await lastRun(w);
  const ls = run!.loopState as { plan?: string[]; planDone?: number };
  assert.equal(reqs(w, "task_plan").length, 1, "one plan call");
  assert.equal(reqs(w, "task_plan")[0]!.model, OPUS);
  assert.deepEqual(ls.plan, ["Open WhatsApp", "Find the contact", "Type the message", "Check it shows in the chat"], "the plan is on the run");
  assert.ok((ls.planDone ?? 0) >= 1, "and ticked as steps finished");
  assert.ok(w.ext.progress.length > 0);
});

q("check-blocks-done-when-message-missing", {}, async (w) => {
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "no", reason: "the message is not visible in the chat" } : { happened: "yes", reason: "ok" }) });
  const run = await ytOrder(w, "play husn song on youtube");
  assert.notEqual(run?.status, "done", "no Done without a passed final check");
  const finals = reqs(w, "effect_check").filter((r) => /whole task/.test(r.text));
  assert.equal(finals.length, 3, "three tries, then the user");
  assert.ok(["waiting_human", "paused", "stuck", "needs_repair"].includes(run!.status), `asks the user (${run!.status})`);
}, true);

q("full-snapshot-no-cut-in-quality", { world: { wa: { contacts: Array.from({ length: 260 }, (_, i) => `Person ${String(i).padStart(3, "0")} Surname`) } } }, async (w) => {
  await w.human.say(WA);
  const first = reqs(w, "explore_act").find((r) => /<page>/.test(r.text))!;
  assert.match(first.text, /Person 259 Surname/, "the last element of a long page is sent");
  assert.doesNotMatch(first.text, /more elements not shown|more links \/ texts like these/, "no cut line");
});

