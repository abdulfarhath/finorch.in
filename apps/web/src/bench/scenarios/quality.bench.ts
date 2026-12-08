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

/**
 * A scenario with quality mode on (or off) for its body.
 * QUALITY_PROOF=off runs every FEATURE row with the switch OFF: each must then fail (its "fails without the fix" proof).
 * An INVARIANT row (`invariant: true`) states something that must hold in its intended mode whatever the proof does
 * (the OFF row itself; the R2 vault row), so QUALITY_PROOF=off leaves it in that mode and it must still pass.
 * Targeted per-row breaks of the product code: src/bench/proofs/quality-proofs.ts (docs/review/quality-proofs.md).
 */
export function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>, on = true, invariant = false): void {
  scenario(name, o, async (w, t) => {
    setQualityFirst(process.env.QUALITY_PROOF === "off" && !invariant ? false : on);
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
}, false, true);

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


// ── Q4 / Q5: replay confirm and repair ────────────────────────────────────────────────────────────────────────────────

q("replay-confirms-before-act", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const asked = w.model.log.length;
  const doubtful = (req: { model: string }) => (req.model === SONNET ? { right_page: "unsure", right_target: "unsure", reason: "cannot tell" } : { right_page: "yes", right_target: "yes", reason: "the Opus look agrees" });
  w.model.use({ replay_confirm: doubtful });
  const run = await runSkill(w, sub.id, WA);
  const after = w.model.log.slice(asked);
  const confirms = after.filter((r) => r.tool === "replay_confirm");
  assert.ok(confirms.length >= 2, "a confirm before the acts");
  assert.ok(confirms.some((r) => r.model === SONNET), "the quick confirm is Sonnet");
  assert.ok(confirms.some((r) => r.model === OPUS), "a doubt gets an Opus look");
  // each confirm comes before the act it guards: the first confirm precedes the first typed text of the replay
  assert.ok(confirms[0]!.n < Math.max(...after.map((r) => r.n)));
  assert.notEqual((await w.allRuns()).find((r) => r.id === run!.id)?.status, "failed");
  assert.deepEqual(w.typed("whatsapp.test").map((t) => t.text).filter((t) => t === "chinnu").length >= 2, true, "code still typed the values (R2)");
});

q("replay-wrong-page-is-not-acted-on", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const typedBefore = w.typed("whatsapp.test").length;
  w.model.use({ replay_confirm: () => ({ right_page: "no", right_target: "no", reason: "another page" }) });
  const run = await runSkill(w, sub.id, WA);
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.notEqual(end.status, "done", "the user is asked");
  assert.equal(w.typed("whatsapp.test").length, typedBefore, "nothing was typed on a page that is not the step's");
});

q("repair-gets-3-tries-then-asks", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ explore_act: () => ({ op: "CLICK", target_id: 9999, reason: "the search box" }) });
  const asked = w.model.log.length;
  const run = await runSkill(w, sub.id, WA);
  const looks = w.model.log.slice(asked).filter((r) => r.tool === "explore_act");
  assert.equal(looks.length, 3, `three repair looks, got ${looks.length}`);
  assert.ok(looks.every((r) => r.model === OPUS), "all on Opus");
  assert.notEqual((await w.allRuns()).find((r) => r.id === run!.id)?.status, "done", "then the user");
});

// ── Q6: masked screenshots ────────────────────────────────────────────────────────────────────────────────────────────

const shots = (w: World) => w.model.log.filter((r) => r.images > 0);

q("screenshot-fields-masked-black", {}, async (w) => {
  w.ext.shotMode = "ok";
  await w.human.say(WA);
  const sent = shots(w);
  assert.ok(sent.length > 0, "the page-reading calls carried a screenshot");
  assert.ok(sent.every((r) => r.tool !== "explore_act" || r.model === SONNET));
  assert.ok(sent.every((r) => r.imageTokens > 0), "image tokens are counted");
  const fake = w.ext.shotsSent.find((s) => s.rects.length > 0)!;
  const img = decodePng(Buffer.from(fake.png, "base64"))!;
  assert.equal(verifyBlack(img.rgba, img.w, img.h, fake.rects as [number, number, number, number][], 1).ok, true, "every covered box is black in the image the model got");
  // R11: the ai_usage row of an image call counts its image tokens (input_t).
  const rows = await w.db.owner.execute(`select input_t from ai_usage where purpose = 'explore' order by created_at`) as unknown as { rows?: { input_t: number }[] };
  assert.ok((rows.rows ?? (rows as unknown as { input_t: number }[])).some((r) => r.input_t >= sent[0]!.imageTokens), "ai_usage counts the image tokens");
});

for (const mode of ["unmasked", "partial", "echo-skipped", "no-boxes", "field-skipped", "other-page", "bad-png", "size-mismatch"] as const) {
  q(`unmasked-screenshot-never-sent:${mode}`, {}, async (w) => {
    w.ext.shotMode = mode;
    await w.human.say(WA);
    assert.ok(w.ext.shotsSent.length > 0, "the extension did send a screenshot frame");
    assert.equal(shots(w).length, 0, `a ${mode} screenshot reaches no model`);
    assert.ok(reqs(w, "explore_act").length > 0, "the run goes on with the table alone");
  });
}

q("echoed-value-masked", {}, async (w) => {
  w.ext.shotMode = "ok";
  await w.human.say(WA);
  const withEcho = w.ext.shotsSent.filter((s) => s.asked.length > 0);
  assert.ok(withEcho.length > 0, "the server named elements that hold a typed value (a chat row, a bubble)");
  for (const s of withEcho) assert.ok(s.asked.every((id) => s.ids.includes(id)), "every echoed element is covered");
  assert.ok(shots(w).length > 0);
  // An extension that skipped the echoed elements: the screenshot is refused (not-covered), the table goes alone.
  const from = w.model.log.length;
  w.ext.shotMode = "echo-skipped";
  await w.human.newChat();
  await w.human.say("message husn saying hello on whatsapp");
  assert.equal(w.model.log.slice(from).filter((r) => r.images > 0).length, 0);
});

q("vault-value-never-in-screenshot-or-prompt", {}, async (w) => {
  w.ext.shotMode = "ok";
  await w.human.say(WA);
  for (const r of w.model.log.filter((x) => ["effect_check", "replay_confirm", "task_plan"].includes(x.tool))) assert.doesNotMatch(r.text, /\bchinnu\b/i, `${r.tool} #${r.n} holds a value`);
  for (const s of w.ext.shotsSent) { // the picture is boxes on white: no text, so no value; its covered ids include every echo
    const img = decodePng(Buffer.from(s.png, "base64"))!;
    const colours = new Set<number>();
    for (let i = 0; i < img.rgba.length; i += 4) colours.add(img.rgba[i]!);
    assert.deepEqual([...colours].sort(), [0, 255], "only black and white pixels");
  }
}, true, true);
