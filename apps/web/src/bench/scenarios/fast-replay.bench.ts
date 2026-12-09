/**
 * C1 (lane fast-replay): a saved skill replays with no model call when the page fingerprint matches. Quality mode is ON in
 * these rows (the Q4 confirm is the model call this lane removes). Each row says what fails without its fix:
 *  - second-replay-no-model-calls: without the fingerprint gate the Q4 confirm runs before every step again.
 *  - first-replay-confirms-then-fingerprints: the confirm must still run when no fingerprint exists (a new skill, a new page).
 *  - changed-page-confirms-and-heals-once: on drift the confirm still runs and ONE heal call fixes the step (and notes the new label).
 * The model is the scripted transport: no paid API is called.
 */
import "../harness/env";
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { setQualityFirst } from "@/lib/policy";
import { q as sql } from "../harness/checks";
import { lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { scenario, type ScenarioOptions } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const NO_ROTATE = { wa: { rotate: false, newOnTop: false } };

function q(name: string, o: ScenarioOptions, fn: (w: World, t: TestContext) => Promise<void>): void {
  // main-green: the switch holds until the world closed (scenario.ts resets it), not only while the body runs.
  scenario(name, { ...o, before: () => { o.before?.(); setQualityFirst(true); } }, fn);
}
const calls = (w: World, from: number, tool?: string) => w.model.log.slice(from).filter((r) => !tool || r.tool === tool);

q("fast-replay:first-replay-confirms-then-fingerprints", { world: NO_ROTATE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const from = w.model.log.length;
  await runSkill(w, sub.id, WA);
  assert.ok(calls(w, from, "replay_confirm").length > 0, "no fingerprint yet: the Q4 confirm runs");
  const rows = await sql<{ fp: { sig?: string } }>(w, `select fingerprint as fp from resolver_cache where user_id = '${w.user.id}'`);
  assert.ok(rows.length > 0 && rows.every((r) => typeof r.fp.sig === "string"), "every step that worked left a fingerprint with its page");
});

q("fast-replay:second-replay-no-model-calls", { world: NO_ROTATE }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const t1 = performance.now();
  await runSkill(w, sub.id, WA, { approve: true }); // 1st replay: confirms, writes the fingerprints
  await w.idle();
  const ms1 = performance.now() - t1;
  const calls1 = w.model.log.length;
  const from = w.model.log.length;
  const t2 = performance.now();
  const typedBefore = w.typed("whatsapp.test").length;
  const run = await runSkill(w, sub.id, WA, { approve: true });
  assert.equal(calls(w, from, "replay_confirm").length, 0, "fingerprint matches: no Opus / Sonnet confirm");
  assert.equal(calls(w, from, "explore_act").length, 0, "no heal call");
  // Run-level calls stay (the order text into values, the one end-of-task check, the chat words); no STEP makes a model call.
  const ms2 = performance.now() - t2;
  if (process.env.FAST_REPLAY_TIMES) (await import("node:fs")).appendFileSync(process.env.FAST_REPLAY_TIMES, `first replay (confirm path) ${ms1.toFixed(0)} ms, ${calls1} model calls in the world so far; second replay (fingerprint path) ${ms2.toFixed(0)} ms, ${calls(w, from).length} run-level calls, ${calls(w, from, "replay_confirm").length} confirms\n`);
  const stepCalls = calls(w, from).map((r) => r.tool).filter((t) => !["order_values", "effect_check", "brain_reply"].includes(t));
  assert.deepEqual(stepCalls, [], "no step makes a model call on a page that matches");
  assert.ok(calls(w, from, "effect_check").length <= 1, "one end-of-task check at most, none per step");
  assert.ok(w.typed("whatsapp.test").length > typedBefore, "code still typed the values (R2)");
  assert.notEqual((await w.allRuns()).find((r) => r.id === run!.id)?.status, "failed");
});

q("fast-replay:changed-page-confirms-and-heals-once", { world: NO_ROTATE, invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  await runSkill(w, sub.id, WA, { approve: true });
  await runSkill(w, sub.id, WA, { approve: true }); // fingerprints are in
  (w.wa.opts as { searchLabel: string }).searchLabel = "Search or start a new chat";
  const from = w.model.log.length;
  const run = await runSkill(w, sub.id, WA);
  assert.ok(calls(w, from, "replay_confirm").length > 0, "drift: the Q4 confirm still runs");
  assert.equal(calls(w, from, "explore_act").length, 1, "exactly one heal call");
  const end = (await w.allRuns()).find((r) => r.id === run!.id)!;
  assert.notEqual(end.status, "failed");
  const ls = end.loopState as { repairs?: { kind: string; label?: string }[] };
  assert.ok((ls.repairs ?? []).some((n) => n.kind === "target" && /Search or start a new chat/i.test(n.label ?? "")), "the healed label is noted for the next version");
  void lastRun;
});
