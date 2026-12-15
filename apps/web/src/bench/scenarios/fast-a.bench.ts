/**
 * D-fastA ("option A", the owner's fast and cost-effective choice): one page-reading call per learning step returns the op and
 * the element index together; no per-step Opus check (the final check before Done stays); a bad index is asked again once,
 * then the owner; the text to type that the order gives comes from the small model; a screenshot only when the table is not
 * enough or after a failure. Quality mode is ON in every row (the shipped mode), accurate tier, lean shots (the env default).
 *
 * Rows:
 *   fastA:compare-checked-vs-one    the scorecard's five owner flows (plus a page reader that picks a wrong id on every 2nd
 *                                   answer) run in both modes: option A may not lose success, may not add asks, wrong acts or
 *                                   false Done, and must cost fewer page-loop calls and tokens. FASTA_REPORT=1 writes
 *                                   docs/review/fast-a.md (the numbers in DECISIONS_LOG D-fastA come from it).
 *   fastA:one-call-per-step         no step check; one final check; page reads per act no more than with the checks.
 *   fastA:final-check-blocks-false-done   the final check still refuses Done when the page lacks the result.
 *   fastA:bad-index-asked-again-once-then-owner   a wrong id is not acted on, asked again ONCE with the note and a picture,
 *                                   then the owner's step (checked mode keeps its 3 tries).
 *   fastA:type-onto-a-button-is-a-bad-index      a TYPE aimed at a button is refused before any act; the run then works.
 *   fastA:text-to-type-on-the-small-model         order-values runs on the small model (Opus in checked mode).
 *   fastA:screenshot-only-when-the-table-is-thin  named pages: no routine picture; an unnamed drag page: a picture.
 *   fastA:payment-still-stops       a page read that CLICKs a Pay button still opens the owner's payment card; nothing paid.
 *   fastA:quality-off-untouched     quality mode off: the switch changes nothing (same calls as checked).
 */
import "../harness/env";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { rules } from "@orchesh/db";
import { setQualityFirst, setStepCalls, type StepCalls } from "@/lib/policy";
import { lastRun, waOrder, ytOrder } from "../harness/flows";
import { siteScript, liteScript, viewOf, whatsappScript, youtubeScript } from "../harness/explorer-policy";
import { CASES, runCase, type CaseName, type RunMetrics } from "../harness/scorecard";
import { resetTestSwitches, scenario, shippedStopList, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";

function q(name: string, mode: StepCalls, o: ScenarioOptions, fn: (w: World) => Promise<void>): void {
  scenario(name, { ...o, before: () => { o.before?.(); setQualityFirst(true); setStepCalls(mode); } }, fn);
}
const reqs = (w: World, tool: string) => w.model.byTool(tool);
const stepChecks = (w: World) => reqs(w, "effect_check").filter((r) => !/whole task/.test(r.text));
const finalChecks = (w: World) => reqs(w, "effect_check").filter((r) => /whole task/.test(r.text));
const shotsAsked = (w: World) => w.ext.framesIn.filter((f) => "shot_ids" in f.raw).length;
const okActs = (w: World) => w.ext.acts.filter((a) => a.reply === "ok").length;

// ── the comparison (before / after) ─────────────────────────────────────────────────────────────────────────────────────

interface Sum { runs: number; success: number; asks: number; wrong: number; falseDone: number; stepCalls: number; tokensIn: number; tokensOut: number; images: number; acts: number; modelCalls: number }
const zero = (): Sum => ({ runs: 0, success: 0, asks: 0, wrong: 0, falseDone: 0, stepCalls: 0, tokensIn: 0, tokensOut: 0, images: 0, acts: 0, modelCalls: 0 });
function add(s: Sum, r: RunMetrics): void {
  s.runs++; s.success += r.ok ? 1 : 0; s.asks += r.asks; s.wrong += r.wrong; s.falseDone += r.falseDone ?? 0; s.modelCalls += r.modelCalls;
  s.stepCalls += r.stepCalls ?? 0; s.tokensIn += r.tokensIn ?? 0; s.tokensOut += r.tokensOut ?? 0; s.images += r.images ?? 0; s.acts += r.acts ?? 0;
}
const per = (n: number, d: number) => (d ? Math.round((n / d) * 100) / 100 : 0);
const row = (label: string, s: Sum) =>
  `| ${label} | ${s.success}/${s.runs} | ${s.falseDone} | ${s.asks} | ${s.wrong} | ${per(s.stepCalls, s.acts)} | ${Math.round(per(s.tokensIn, s.acts))} | ${Math.round(per(s.tokensOut, s.acts))} | ${per(s.images, s.acts)} | ${per(s.modelCalls, s.runs)} |`;
const HEAD = "| mode | pass | false Done | asks | wrong acts | page-loop calls / act | input tokens / act | output tokens / act | screenshots / act | all model calls / run |\n|---|---|---|---|---|---|---|---|---|---|";

async function measure(mode: StepCalls, cases: readonly CaseName[], runs: number, fumbleEvery?: number): Promise<{ sum: Sum; by: Map<CaseName, Sum> }> {
  const sum = zero();
  const by = new Map<CaseName, Sum>();
  for (const name of cases) {
    const s = zero();
    for (let i = 0; i < runs; i++) {
      resetTestSwitches();
      setQualityFirst(true);
      setStepCalls(mode);
      try {
        const r = await runCase(name, fumbleEvery ? { model: "opus", fumbleEvery } : {});
        add(s, r);
        add(sum, r);
      } finally { resetTestSwitches(); }
    }
    by.set(name, s);
  }
  return { sum, by };
}

test("fastA:compare-checked-vs-one", { timeout: 900_000 }, async (t) => {
  const runs = Number(process.env.FASTA_RUNS ?? 2);
  const before = await measure("checked", CASES, runs);
  const after = await measure("one", CASES, runs);
  // A page reader that picks an id that is not on the page on every 2nd answer: the bad-index path is exercised.
  const fumbleBefore = await measure("checked", ["whatsapp", "form"], runs, 2);
  const fumbleAfter = await measure("one", ["whatsapp", "form"], runs, 2);
  const lines = [
    HEAD,
    row("checked (before: a step check per page-changing step)", before.sum),
    row("one (option A: one call per step)", after.sum),
    row("checked, wrong id every 2nd read", fumbleBefore.sum),
    row("one, wrong id every 2nd read", fumbleAfter.sum),
  ];
  const cases = ["| case | mode | pass | asks | page-loop calls / act | input tokens / act |", "|---|---|---|---|---|---|"];
  for (const name of CASES) for (const [m, r] of [["checked", before], ["one", after]] as const) {
    const s = r.by.get(name)!;
    cases.push(`| ${name} | ${m} | ${s.success}/${s.runs} | ${s.asks} | ${per(s.stepCalls, s.acts)} | ${Math.round(per(s.tokensIn, s.acts))} |`);
  }
  const table = `${lines.join("\n")}\n\n${cases.join("\n")}`;
  t.diagnostic(`\n${table}`);
  if (process.env.FASTA_REPORT === "1") {
    const path = resolve(process.cwd(), process.cwd().endsWith("apps/web") ? "../../docs/review/fast-a.md" : "docs/review/fast-a.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `<!-- generated by apps/web/src/bench/scenarios/fast-a.bench.ts (FASTA_REPORT=1); scripted bench model, no paid call -->\n# D-fastA bench: one call per step vs a step check per step\n\nQuality mode, accurate tier, lean shots; ${runs} runs of each case in a fresh simulator world. Tokens are the scripted transport's count (characters / 4 plus image tokens) of the page-loop requests (page reads, step and final checks, plans, text-to-type lookups). The scripted page reader answers the same in both modes, so this bench shows cost and behaviour, not how a real model reads pages.\n\n${table}\n`);
  }
  for (const [b, a, what] of [[before.sum, after.sum, "clean"], [fumbleBefore.sum, fumbleAfter.sum, "wrong id every 2nd read"]] as const) {
    assert.ok(a.success >= b.success, `${what}: option A passes no fewer runs (${a.success} vs ${b.success})`);
    assert.ok(a.falseDone <= b.falseDone && a.falseDone === 0, `${what}: no false Done (${a.falseDone})`);
    assert.ok(a.wrong <= b.wrong, `${what}: no more wrong acts (${a.wrong} vs ${b.wrong})`);
    assert.ok(a.asks <= b.asks, `${what}: no more asks of the owner (${a.asks} vs ${b.asks})`);
  }
  assert.ok(per(after.sum.stepCalls, after.sum.acts) < per(before.sum.stepCalls, before.sum.acts), "fewer page-loop calls per act");
  assert.ok(per(after.sum.tokensIn, after.sum.acts) < per(before.sum.tokensIn, before.sum.acts), "fewer input tokens per act");
});

// ── behaviour rows ───────────────────────────────────────────────────────────────────────────────────────────────────

q("fastA:one-call-per-step", "one", {}, async (w) => {
  const run = await waOrder(w, WA);
  assert.equal(run?.status, "done");
  assert.equal(stepChecks(w).length, 0, "no per-step check");
  assert.equal(finalChecks(w).length, 1, "the final check before Done stays");
  // One read per act at most, plus the read that answers DONE (a batched read covers several acts).
  assert.ok(reqs(w, "explore_act").length <= okActs(w) + 1, `one page read per act (${reqs(w, "explore_act").length} reads, ${okActs(w)} acts)`);
  assert.ok(reqs(w, "explore_act").every((r) => r.images === 0), "no picture with a routine read of a named page");
});

q("fastA:checked-mode-keeps-the-step-checks", "checked", {}, async (w) => {
  await waOrder(w, WA);
  assert.ok(stepChecks(w).length > 0, "checked mode: the step checks run as before");
  assert.equal(finalChecks(w).length, 1);
});

q("fastA:final-check-blocks-false-done", "one", {}, async (w) => {
  w.model.use({ effect_check: (req) => (/whole task/.test(req.text) ? { happened: "no", reason: "the video is not playing" } : { happened: "yes", reason: "ok" }) });
  const run = await ytOrder(w, "play husn song on youtube");
  assert.notEqual(run?.status, "done", "no Done without a passed final check");
  assert.ok(finalChecks(w).length >= 1, "the final check ran");
  assert.equal(stepChecks(w).length, 0, "and no step check");
});

const badIndexRow = (mode: StepCalls, reads: number) => q(`fastA:bad-index-${mode}`, mode, { invariants: false }, async (w) => {
  w.ext.shotMode = "ok";
  const base = siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });
  let bad = 0;
  w.model.use({ explore_act: (req: Parameters<typeof base>[0]) => {
    const v = viewOf(req);
    if (v.noPage || v.done.length) return base(req);
    bad++;
    return { op: "CLICK", target_id: 99999, reason: "open the chat" };
  } });
  await w.human.say(WA);
  assert.equal(bad, reads, `${mode}: ${reads} page reads on the first page`);
  const run = await lastRun(w);
  assert.equal(run?.status, "waiting_human", `then the owner does the step (${run?.status})`);
  assert.ok(!w.ext.acts.some((a) => a.op === "CLICK" && a.reply === "ok"), "nothing was clicked on a wrong id");
  const reask = reqs(w, "explore_act").filter((r) => /99999/.test(r.text));
  assert.ok(reask.length >= 1, "the re-ask carries the note about the wrong id");
  if (mode === "one") {
    assert.match(reask[0]!.text, /99999 is not in the current table/);
    assert.ok(reask[0]!.images > 0, "the one re-ask carries a masked picture");
  }
});
badIndexRow("one", 2);
badIndexRow("checked", 3);

q("fastA:type-onto-a-button-is-a-bad-index", "one", {}, async (w) => {
  const base = siteScript({ wa: whatsappScript(), yt: youtubeScript(), lite: liteScript() });
  let tried = false;
  w.model.use({ explore_act: (req: Parameters<typeof base>[0]) => {
    const v = viewOf(req);
    const btn = v.rows.find((r) => r.role === "button");
    if (!tried && !v.noPage && btn) { tried = true; return { op: "TYPE", target_id: btn.id, value: "session.search_query", reason: "type the name" }; }
    return base(req);
  } });
  const run = await waOrder(w, WA);
  assert.ok(tried, "the bad TYPE was answered");
  assert.ok(reqs(w, "explore_act").some((r) => /not a box that takes typing/.test(r.text)), "the re-ask says why");
  assert.ok(!w.ext.acts.some((a) => a.op === "TYPE" && a.role === "button"), "nothing typed onto a button");
  assert.equal(run?.status, "done", "the run then works");
  assert.ok(w.sent().some((s) => s.contact === "chinnu" && s.text === "hi"), "the message went to chinnu");
});

const smallTextRow = (mode: StepCalls) => q(`fastA:text-to-type-model-${mode}`, mode, {}, async (w) => {
  await waOrder(w, WA);
  await w.human.newChat();
  await ytOrder(w, "play husn song on youtube");
  const models = [...new Set(reqs(w, "order_values").map((r) => r.model))];
  assert.ok(reqs(w, "order_values").length >= 1, "a TYPE looked up its text in the order");
  assert.deepEqual(models, mode === "one" ? ["bench-small"] : ["claude-opus-5-5"], `${mode}: order-values on ${models}`);
});
smallTextRow("one");
smallTextRow("checked");

q("fastA:screenshot-only-when-the-table-is-thin", "one", {}, async (w) => {
  w.ext.shotMode = "ok";
  await ytOrder(w, "play husn song on youtube");
  const named = shotsAsked(w);
  assert.ok(named <= 1, `named pages: the end-of-task look only (${named})`);
  assert.ok(reqs(w, "explore_act").every((r) => r.images === 0), "no picture with a routine page read");
  await w.human.newChat();
  await w.human.say("on https://books.test/drag_and_drop drag A onto B");
  const dragReads = reqs(w, "explore_act").filter((r) => /draggable/.test(r.text));
  assert.ok(dragReads.length > 0 && dragReads.some((r) => r.images > 0), "the unnamed drag tiles: the page read carries a masked picture");
  assert.equal((await lastRun(w))?.status, "done");
});

q("fastA:payment-still-stops", "one", { invariants: false }, async (w) => {
  shippedStopList();
  const HOST = "shop.test";
  w.browser.serve(HOST, () => ({ html: "<!doctype html><html><head><title>Pay fee</title></head><body><main><h1>Pay fee</h1><button onclick=\"window.__fixture.log('paid', {})\">Pay ₹1,500</button></main></body></html>" }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  w.model.use({ explore_act: (req) => {
    const v = viewOf(req);
    if (v.noPage) return { op: "OPEN", url: `https://${HOST}/`, reason: "open the page" };
    const pay = v.rows.find((r) => r.role === "button");
    return pay ? { op: "CLICK", target_id: pay.id, reason: "pay the fee" } : { op: "DONE", reason: "done" };
  } });
  await w.human.say(`pay the fee on ${HOST}`);
  assert.equal(w.browser.events.filter((e) => e.kind === "paid").length, 0, "nothing was paid");
  const run = await lastRun(w);
  assert.notEqual(run?.status, "done", `the payment is the owner's (${run?.status})`);
});

q("fastA:quality-off-untouched", "one", { before: () => undefined }, async (w) => {
  setQualityFirst(false);
  await waOrder(w, WA);
  for (const t of ["task_plan", "effect_check", "replay_confirm"]) assert.equal(reqs(w, t).length, 0, `${t}: no call with quality off`);
  assert.ok(w.model.log.every((r) => r.model.startsWith("bench-")), "the old small-first models only");
});
