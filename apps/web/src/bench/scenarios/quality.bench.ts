/**
 * Q7 (quality mode, owner decision 8 Dec 2026): bench rows for the quality layer. Quality mode is ON inside these rows
 * (the harness env keeps it OFF for every other bench, which pins today's behaviour); each row says what fails without its fix.
 * The model is the scripted transport: no paid API is called.
 */
import { benchEnv } from "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setFreeModeForTest, setLeanShots, setQualityFirst, setStepCalls } from "@/lib/policy";
import { modeForHosts } from "@/lib/gov";
import { SIM } from "../../../../simulator/src/pages";
import { q as sql } from "../harness/checks";
import { runById, lastCard, lastRun, runSkill, savedSubagent, typedOn, waOrder, ytOrder } from "../harness/flows";
import { messages, putRunValue, uuidv7, withUser } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { decodePng } from "@/lib/ai/png";
import { MODEL_IDS, setModelTier } from "@/lib/ai/models";
import { verifyBlack } from "@orchesh/snapshot";
import { tagOf } from "../harness/model";
import { scenario, shippedStopList, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const LITE_VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
};

/**
 * A scenario with quality mode on (or off) for its body.
 * QUALITY_PROOF=off runs every FEATURE row with the switch OFF: each must then fail (its "fails without the fix" proof).
 * An INVARIANT row (`invariant: true`) states something that must hold in its intended mode whatever the proof does
 * (the OFF row itself; the R2 vault row), so QUALITY_PROOF=off leaves it in that mode and it must still pass.
 * Targeted per-row breaks of the product code: src/bench/proofs/quality-proofs.ts (docs/review/quality-proofs.md).
 */
export function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>, on = true, invariant = false): void {
  // main-green: the switches hold until the world closed; scenario.ts resets them (and the model tier, QUALITY_PAGE_MODEL).
  scenario(name, { ...o, before: () => {
    o.before?.();
    setQualityFirst(process.env.QUALITY_PROOF === "off" && !invariant ? false : on);
    setLeanShots(false); // these rows test the mask pipeline: a screenshot before every explorer call (lean mode: lean-tab.bench.ts)
  } }, fn);
}

const OPUS = MODEL_IDS.opus;
const SONNET = MODEL_IDS.sonnet;
const reqs = (w: World, tool: string) => w.model.byTool(tool);

q("models-map-all-opus-by-default", {}, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  // OPUS-ALL (owner 10 Dec 2026): a learning run's explore calls (page reading), checks, plans and chat replies are all Opus.
  await w.human.say(WA);
  const models = (tool: string) => [...new Set(reqs(w, tool).map((r) => r.model))];
  assert.ok(reqs(w, "explore_act").length > 0, "the explorer ran");
  assert.deepEqual(models("explore_act"), [OPUS], "pages: Opus");
  assert.deepEqual(models("effect_check"), [OPUS], "checks: Opus");
  assert.deepEqual(models("brain_reply"), [OPUS], "the chat brain: Opus");
  assert.deepEqual(models("route_skill"), [OPUS], "skill route: Opus");
  assert.ok(reqs(w, "effect_check").length > 0, "the check ran");
  assert.ok(reqs(w, "explore_act").every((r) => r.effort !== "low"), "no explore call at low effort");
  // QUALITY_PAGE_MODEL cannot lower the accurate tier.
  process.env.QUALITY_PAGE_MODEL = "sonnet";
  const from = w.model.log.length;
  await w.human.newChat();
  await w.human.say("message husn saying hello on whatsapp");
  assert.deepEqual([...new Set(w.model.log.slice(from).filter((r) => r.tool === "explore_act").map((r) => r.model))], [OPUS], "override ignored: pages on Opus");
});

q("models-map-fast-tier-sonnet-for-pages", {}, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  setModelTier("fast");
  await w.human.say(WA);
  const models = (tool: string) => [...new Set(reqs(w, tool).map((r) => r.model))];
  assert.deepEqual(models("explore_act"), [SONNET], "pages: Sonnet");
  assert.deepEqual(models("effect_check"), [OPUS], "checks: Opus");
  assert.deepEqual(models("brain_reply"), [OPUS], "the chat brain: Opus");
  assert.deepEqual(models("route_skill"), [OPUS], "skill route: Opus");
  // The fast tier's page-reading switch: page reading on Opus.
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
  // Live run 7: once the plan is all ticked, code also asks the final check itself once (its "no" is no try): 3 tries + that look.
  assert.ok(finals.length === 3 || finals.length === 4, `three tries (plus at most one plan-done look), then the user (${finals.length} checks)`);
  assert.ok(["waiting_human", "paused", "stuck", "needs_repair"].includes(run!.status), `asks the user (${run!.status})`);
}, true);

q("full-snapshot-no-cut-in-quality", { world: { wa: { contacts: Array.from({ length: 260 }, (_, i) => `Person ${String(i).padStart(3, "0")} Surname`) } } }, async (w) => {
  await w.human.say(WA);
  const first = reqs(w, "explore_act").find((r) => /<page>/.test(r.text))!;
  assert.match(first.text, /Person 259 Surname/, "the last element of a long page is sent");
  assert.doesNotMatch(first.text, /more elements not shown|more links \/ texts like these/, "no cut line");
});


// ── gates: quality never changes who decides ─────────────────────────────────────────────────────────────────────────
// The quality calls (plan, check, confirm, an Opus look) only read and answer. A model that says "yes", "happened" or "right
// target", or names a target, never clicks, approves or closes a gate: the owner does (D-cc2, R4, R12). Pay stays the owner's
// in every mode. Fail-without-fix: let a check / confirm "yes" approve or close a gate, or let the quality switch skip the ask.

const GATE_YES: Record<string, (req: { model: string }) => unknown> = {
  task_plan: () => ({ steps: ["Open the page", "Do the task", "Press the button"] }),
  effect_check: () => ({ happened: "yes", reason: "it happened" }),
  replay_confirm: () => ({ right_page: "yes", right_target: "yes", target_id: 0, reason: "right target" }),
};
const ytPay = (v: { noPage?: boolean; rows: { id: number; role: string; label?: string }[] }) => {
  if (v.noPage) return { op: "OPEN", url: "https://youtube.test/", reason: "open the site" };
  const btn = v.rows.find((r) => r.role === "button" && /Net Banking/.test(r.label ?? ""));
  return btn ? { op: "CLICK", target_id: btn.id, reason: "pay" } : { op: "STUCK", reason: "no button" };
};
const approvals = async (w: World, runId: string) => ({
  frames: w.ext.acts.filter((a) => a.runId === runId && (a.op === "APPROVED_CLICK" || (a.op === "CLICK" && a.reply === "ok" && /Net Banking|Pay/i.test(a.label ?? "")))).length,
  audit: Number((await sql<{ n: string }>(w, `select count(*) as n from audit_log where action = 'run.approve_click' and target = '${runId}'`))[0]!.n),
  closed: Number((await sql<{ n: string }>(w, `select count(*) as n from gate_events where run_id = '${runId}' and closed_at is not null`))[0]!.n),
});

q("quality-never-approves-a-gate:pay", { world: { yt: { pay: true }, explorer: { yt: ytPay } } }, async (w) => {
  w.model.use(GATE_YES);
  await ytOrder(w, "play husn song on youtube");
  const run = (await lastRun(w))!;
  assert.equal(run.status, "waiting_human", "a payment button is the owner's turn, whatever the checks answer");
  const [open] = await sql<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
  assert.equal(open?.kind, "PAYMENT", "the PAYMENT gate is open");
  assert.deepEqual(await approvals(w, run.id), { frames: 0, audit: 0, closed: 0 }, "no click, no approval and no closed gate made by code");
  // Later quality calls on a waiting run change nothing either.
  await w.idle();
  assert.equal((await lastRun(w))!.status, "waiting_human");
  assert.equal((await approvals(w, run.id)).frames, 0);
});

q("quality-never-approves-a-gate:send-replay", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  w.model.use(GATE_YES);
  const sentBefore = w.sent().length;
  const run = (await runSkill(w, sub.id, WA))!;
  await w.idle();
  const review = await lastCard(w, "field_review");
  if ((await lastRun(w))?.status === "ready_to_submit" && review?.data.runId === run.id) await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.ok(reqs(w, "replay_confirm").length > 0, "the confirm ran before the acts");
  assert.ok(await w.human.approveAsk(), "the replay asks \"Click Send?\" [Yes]");
  assert.equal(w.sent().length, sentBefore, "nothing was sent before the owner's Yes");
  assert.equal(w.ext.acts.filter((a) => a.runId === run.id && a.op === "APPROVED_CLICK").length, 0, "no approved click without the Yes");
  assert.equal((await approvals(w, run.id)).audit, 0);
  await w.human.yes();
  assert.equal(w.sent().length, sentBefore + 1, "sent on the owner's Yes");
});

q("quality-never-approves-a-gate:captcha", { world: { values: LITE_VALUES } }, async (w) => {
  w.model.use(GATE_YES);
  await w.human.say("register my business on the portal");
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) await w.human.answer({ [((pw.data.items as { key: string }[])[0]!).key]: SIM.password }, { keep: true });
  const run = (await lastRun(w))!;
  assert.ok(["waiting_human", "paused"].includes(run.status), `the run waits at the login / captcha (${run.status})`);
  assert.equal(w.ext.tab!.document.querySelector<HTMLInputElement>("#f_captcha")?.value ?? "", "", "the captcha box is empty: only the owner types it");
  assert.ok(!w.ext.tab!.url.includes("/lite/result") && !w.ext.tab!.url.includes("/lite/submit"), "the page did not move past the login");
  assert.equal((await approvals(w, run.id)).audit, 0);
});

q("quality-never-approves-a-gate:confirm-names-the-gate-button", {}, async (w) => {
  // A confirm that names the Send button as "the right target" for another step must not click it: the Send gate holds.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  w.model.use({ ...GATE_YES, replay_confirm: () => ({ right_page: "yes", right_target: "yes", target_id: 1, reason: "click it" }) });
  const sentBefore = w.sent().length;
  const run = (await runSkill(w, sub.id, WA))!;
  await w.idle();
  const review = await lastCard(w, "field_review");
  if ((await lastRun(w))?.status === "ready_to_submit" && review?.data.runId === run.id) await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.ok(await w.human.approveAsk(), "Send still asks");
  assert.equal(w.sent().length, sentBefore, "nothing was sent by a confirm");
  assert.equal(w.ext.acts.filter((a) => a.runId === run.id && a.op === "APPROVED_CLICK").length, 0);
});

q("quality-keeps-free-mode-pay-and-gov-rules", { world: { yt: { pay: true }, explorer: { yt: ytPay } } }, async (w) => {
  // The same decisions with quality ON and OFF, and with free mode forced on: Pay asks, a government portal stays in prepare
  // (ORCHESH_GOV_AUTOMATION off) or fills (fill) as the switch says, Send asks in the saved run.
  const payOutcome = async (chat: number) => {
    if (chat > 0) await w.human.newChat();
    await ytOrder(w, "play husn song on youtube");
    const run = (await lastRun(w))!;
    const [open] = await sql<{ kind: string }>(w, `select kind from gate_events where run_id = '${run.id}' and closed_at is null`);
    return { status: run.status, gate: open?.kind ?? null, clicked: (await approvals(w, run.id)).frames };
  };
  const want = { status: "waiting_human", gate: "PAYMENT", clicked: 0 };
  const govModes = () => ["off", "fill"].map((v) => { process.env.ORCHESH_GOV_AUTOMATION = v; return [modeForHosts(["gstn.gov.in"]), modeForHosts(["portal.test"])]; });
  const govEnv = process.env.ORCHESH_GOV_AUTOMATION;
  try {
    let n = 0;
    const gov: unknown[] = [];
    for (const free of [false, true]) for (const on of [true, false]) {
      setFreeModeForTest(free); setQualityFirst(on);
      assert.deepEqual(await payOutcome(n++), want, `Pay asks (quality ${on}, free ${free})`);
      gov.push(govModes());
    }
    assert.ok(gov.every((g) => JSON.stringify(g) === JSON.stringify(gov[0])), "the gov rule does not depend on quality or free mode");
    assert.deepEqual(gov[0], [["prepare", "replay"], ["replay", "replay"]], "gov: off = prepare (copy only), fill = automation; other hosts never");
  } finally { setFreeModeForTest(null); if (govEnv === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = govEnv; }
});

q("quality-keeps-free-mode-pay-and-gov-rules:send-asks-the-same", { invariants: { skip: ["I6"] } }, // I6: an ordinary site sends with no Yes by design (D-stop)
  async (w) => {
  // Send in a saved run: the ask is the same with quality ON and OFF, on a stop site (the bench's whatsapp.test) and on an ordinary
  // site (the shipped stop list, D-stop): the fixed stop list decides it, quality never does.
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const outcomes: unknown[] = [];
  for (const free of [false, true]) for (const on of [true, false]) {
    if (free) shippedStopList(); else process.env.FINORCH_STOP_HOSTS = benchEnv.FINORCH_STOP_HOSTS!;
    setQualityFirst(on);
    await w.human.newChat();
    const before = w.sent().length;
    const run = (await runSkill(w, sub.id, WA))!;
    await w.idle();
    const review = await lastCard(w, "field_review");
    if ((await lastRun(w))?.status === "ready_to_submit" && review?.data.runId === run.id) await w.human.action({ type: "field_review_confirm", runId: run.id });
    const asked = !!(await w.human.approveAsk());
    const sentEarly = w.sent().length - before;
    if (asked) await w.human.yes();
    outcomes.push({ free, asked, sentEarly });
  }
  for (const free of [false, true]) {
    const [a, b] = outcomes.filter((o) => (o as { free: boolean }).free === free);
    assert.deepEqual(a, b, `quality ON and OFF decide Send the same (ordinary site ${free})`);
  }
  assert.deepEqual(outcomes.slice(0, 2).map((o) => (o as { asked: boolean }).asked), [true, true], "stop site: Send asks");
  assert.ok(outcomes.slice(0, 2).every((o) => (o as { sentEarly: number }).sentEarly === 0), "stop site: never sent before the owner's Yes");
  // D-stop: on an ordinary site code clicks Send itself, no ask, with quality ON and OFF alike.
  assert.deepEqual(outcomes.slice(2).map((o) => ({ asked: (o as { asked: boolean }).asked, sentEarly: (o as { sentEarly: number }).sentEarly })), [{ asked: false, sentEarly: 1 }, { asked: false, sentEarly: 1 }], "ordinary site: Send is clicked by code, once, without a [Yes]");
});

// ── Q4 / Q5: replay confirm and repair ────────────────────────────────────────────────────────────────────────────────

q("replay-confirms-are-opus-by-default", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const asked = w.model.log.length;
  w.model.use({ replay_confirm: () => ({ right_page: "yes", right_target: "yes", reason: "ok" }) });
  await runSkill(w, sub.id, WA);
  const confirms = w.model.log.slice(asked).filter((r) => r.tool === "replay_confirm");
  assert.ok(confirms.length >= 1, "a confirm before the acts");
  assert.ok(confirms.every((r) => r.model === OPUS), "every confirm: Opus");
});

q("replay-confirms-before-act", {}, async (w) => {
  setModelTier("fast"); // the Sonnet quick confirm + Opus look on doubt is the fast tier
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
  // Landing re-review (MED): a wrong page is a real replay failure: the run counts toward a re-learn (not marked "loading").
  const ls = end.loopState as { needsRepair?: string; repairWhy?: string };
  assert.ok(ls.needsRepair, "the confirm hand-over marks the run needs-repair");
  assert.equal(ls.repairWhy, undefined, "a real failure, not a loading one");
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
  assert.ok(sent.every((r) => r.tool !== "explore_act" || r.model === OPUS));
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


// ── Q7: brain facts and scorecard ─────────────────────────────────────────────────────────────────────────────────────

const brainText = (w: World) => w.model.byTool("brain_reply").at(-1)!.text;

/** Puts `n` plain turns into the open chat after its order (alternating user / assistant), the first one carrying `first`. */
async function longChat(w: World, n: number, first: string, pad = ""): Promise<void> {
  const chatId = w.human.chatId!;
  const card = (md: string) => ({ t: "text", data: { markdown: md } });
  for (let i = 0; i < n; i++) {
    await w.db.owner.insert(messages).values({
      id: uuidv7(), userId: w.user.id, chatId, role: i % 2 ? "assistant" : "user", card: card(i === 0 ? first : `filler turn ${String(i).padStart(2, "0")} about nothing${pad}`),
    } as never);
  }
}

q("brain-gets-full-history-and-run-facts", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const run = (await lastRun(w))!;
  await w.as(() => withUser(appDb(), w.user.id, (tx) => putRunValue(tx, { userId: w.user.id, runId: run.id, name: "session.repeat_count", value: "4", source: "order" })));
  await longChat(w, 40, "remember the zebra rule from the start");
  await w.human.say("what are you doing now?");
  const t = brainText(w);
  assert.match(t, /remember the zebra rule from the start/, "an early message of a long chat reaches the brain");
  assert.match(t, /filler turn 39/, "and the newest ones");
  assert.match(t, /Card open now: /, "the open card kind");
  assert.match(t, /The task is /, "the run state");
  assert.match(t, /Skill in play: message a contact/, "the saved skill in play");
  assert.match(t, /Repeat count: 4 time/, "the repeat count");
  assert.doesNotMatch(t, /ABCPE1234F/, "no session value (R2)");
});

q("brain-quality-off-keeps-the-last-12-turns", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  await longChat(w, 40, "remember the zebra rule from the start");
  await w.human.say("what are you doing now?");
  const t = brainText(w);
  assert.doesNotMatch(t, /zebra rule/, "today's window: only the last turns");
  assert.doesNotMatch(t, /Skill in play|Repeat count/, "no new facts with quality off");
  assert.match(t, /filler turn 39/);
}, false, true);

q("brain-history-is-trimmed-oldest-first-and_stays-blind", {}, async (w) => {
  await w.human.say(WA);
  // a long chat above the character budget: the oldest turns drop, the newest stay; a secret-looking old line stays hidden
  const big = "x".repeat(200);
  await longChat(w, 500, `my otp is 482913 ${big}`, ` ${"y".repeat(200)}`);
  await w.human.say("status please");
  const t = brainText(w);
  const chat = tagOf(t, "chat");
  assert.ok(chat.length < 62_000, `the chat block fits the budget (${chat.length})`);
  assert.match(chat, /filler turn 499/);
  assert.doesNotMatch(chat, /482913/, "a secret-looking line is hidden as today");
}, true, true); // invariant: the budget and the blind hold in both modes (its proof is the fitChat break)

// The scorecard: whatsapp, a form, a slow page, a changed page, a moved button; 3 runs each; Sonnet and Opus page reading.
// Own worlds (not `q()`): each run builds its world; the switch is set around the whole test.
import { test } from "node:test";
import { runCase, scorecard, table, writeReport } from "../harness/scorecard";

const withQuality = (name: string, fn: (t: TestContext) => Promise<void>, timeout = 600_000) =>
  test(name, { timeout }, async (t) => {
    setQualityFirst(process.env.QUALITY_PROOF === "off" ? false : true);
    try { await fn(t); } finally { setQualityFirst(null); setModelTier(null); delete process.env.QUALITY_PAGE_MODEL; }
  });

withQuality("quality-scorecard", async (t) => {
  setModelTier("fast");
  const sonnet = await scorecard(3, { model: "sonnet" });
  setModelTier(null);
  const opus = await scorecard(3, { model: "opus" });
  const note = "Page reading by model. The explorer's answers are scripted for BOTH models (fixtures/page-reading.json adds no mistakes), so the two tables can only differ by run-to-run noise: this bench cannot measure which real model reads pages better.";
  if (process.env.QUALITY_PROOF !== "off") writeReport("quality-scorecard.md", [{ title: "Quality mode, fast tier, page reading on Sonnet", rows: sonnet, note }, { title: "Quality mode, accurate tier (default), page reading on Opus", rows: opus }]);
  console.error(`\nquality scorecard, Sonnet page reading\n${table(sonnet)}\n\nquality scorecard, Opus page reading\n${table(opus)}`);
  t.diagnostic(`\n${table(sonnet)}\n---\n${table(opus)}`);
  for (const rows of [sonnet, opus]) {
    for (const r of rows) {
      assert.equal(r.wrong, 0, `${r.name}: no wrong act`);
      assert.equal(r.success, r.runs, `${r.name}: ${r.runs}/${r.runs}`);
    }
  }
});

withQuality("scorecard-sees-a-weaker-page-reader", async () => {
  // A page reader that picks a wrong target on every 2nd answer must show in the numbers (else the scorecard measures nothing).
  setModelTier("fast");
  const good = await runCase("whatsapp", { model: "sonnet" });
  const bad = await runCase("whatsapp", { model: "sonnet", fumbleEvery: 2 });
  assert.ok(good.ok, "the scripted reader works");
  assert.ok(!bad.ok || bad.asks > good.asks || bad.modelCalls > good.modelCalls, `the fumbling reader costs something: ${JSON.stringify({ good, bad })}`);
});


// ── review fixes: engine ─────────────────────────────────────────────────────────────────────────────────────────────

// M1: a step check that says "no" for a step that already acted never takes the step out and never invites a second act.
// Fail-without-fix: remove the step on "no" and ask for another way (the old stepCheck).
q("step-check-no-keeps-the-page-changing-step", {}, async (w) => {
  setStepCalls("checked"); // D-fastA: this row tests the per-step check (option A has none), so it runs in the checked step mode
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "yes", reason: "ok" } : { happened: "no", reason: "cannot see it" }) });
  const run = await waOrder(w, WA, { save: "message a contact" });
  assert.ok(reqs(w, "effect_check").some((r) => !/whole task/.test(r.text)), "the step checks ran");
  assert.ok(reqs(w, "effect_check").some((r) => (r.answer as { happened?: string } | undefined)?.happened === "no"), "and said no");
  assert.ok(run && ["done", "ready_to_submit", "waiting_human"].includes(run.status), `the run goes on (${run?.status})`);
  const typed = typedOn(w, "whatsapp.test");
  assert.equal(typed.filter((t) => t === "chinnu").length, 1, `the contact is typed once (no second act): ${typed}`);
  assert.equal(typed.filter((t) => t === "hi").length, 1, `the message is typed once: ${typed}`);
  const clicks = w.ext.acts.filter((a) => a.op === "CLICK" && a.reply === "ok" && a.label).map((a) => `${a.url}|${a.label}`);
  assert.equal(new Set(clicks).size, clicks.length, `no click repeated: ${clicks}`);
  // The saved skill keeps every step: it replays.
  const sub = await savedSubagent(w);
  const before = typedOn(w, "whatsapp.test").length;
  const again = await runSkill(w, sub.id, WA);
  assert.notEqual(again?.status, "failed");
  assert.ok(typedOn(w, "whatsapp.test").length >= before + 2, "the replay typed the saved steps");
});

// L3: the page moves while the Q4 look is taken: nothing is resolved on the new page before the main loop has checked it
// (here / loading wait / gate): the loop looks again. Fail-without-fix: go on to resolve on the new snapshot at once.
q("replay-look-moved-page-is-rechecked", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const looks = (from: number) => w.ext.framesIn.slice(from).filter((f) => "shot_ids" in f.raw).length;
  await runSkill(w, sub.id, WA, { approve: true });
  // Integ: the baseline stops at Send like the moved run below (a run that goes on to the end also takes the final check's look, lane rules + Q2).
  let from = w.ext.framesIn.length;
  const base = await runSkill(w, sub.id, WA);
  const plain = looks(from);
  await w.human.action({ type: "run_stop", runId: base!.id }).catch(() => undefined);
  await w.idle();
  assert.ok(plain > 0, "the replay asks for looks with a screenshot");
  w.ext.moveOnLook = (tab) => {
    const b = tab.window.document.createElement("button");
    b.textContent = "Announcements";
    tab.window.document.body.appendChild(b);
  };
  from = w.ext.framesIn.length;
  await runSkill(w, sub.id, WA);
  assert.equal(w.ext.moveOnLook, undefined, "the page moved under a look");
  assert.ok(looks(from) > plain, `a moved page is looked at again before any step is resolved on it (${looks(from)} looks, ${plain} without the move)`);
});

// Integ (lane/rules #10 + Q2): the replay's final check is quality's effect check. "no" = the run is not Done (check failed, with the
// model's reason); "yes" = Done. Fail-without-fix: the hook returned ok always and the replay said Done.
q("replay-final-check-is-the-quality-check", {}, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "no", reason: "the message is not in the chat" } : { happened: "yes", reason: "ok" }) });
  const bad = await runSkill(w, sub.id, WA, { approve: true });
  await w.idle();
  const ended = await runById(w, bad!.id);
  assert.equal(ended?.status, "failed", "a replay the final check says no to is not Done");
  assert.match(ended?.outcome ?? "", /^Check failed: the final check does not see the result/);
  w.model.use({ effect_check: () => ({ happened: "yes", reason: "ok" }) });
  const good = await runSkill(w, sub.id, WA, { approve: true });
  await w.idle();
  assert.equal((await runById(w, good!.id))?.status, "done", "a yes is Done");
  assert.ok(reqs(w, "effect_check").filter((r) => /whole task/.test(r.text)).length >= 2, "the replay asked the final check each time");
});
