/**
 * fix-relearn2 (9 Dec, review of 2bc5fb3d): a replay that met a page still loading does not count toward the D-rev25 re-learn rule.
 *  1  a splash that stays blank through the whole back-off (cant_read hand-over) is marked page_loading; twice: no re-learn
 *  2  a step that really broke, twice: re-learn (the rule still works)
 */
import "../harness/env";
import assert from "node:assert/strict";
import { lastRun, runSkill, savedSubagent, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";
import type { World } from "../harness/world";

const WA = "message chinnu saying hi on whatsapp";
const ELSE = "message husn saying hello on whatsapp";
const BLANK_FOR_MS = 100_000; // longer than the whole back-off (~40 s): the page never shows a control
type Loop = { repairWhy?: string; needsRepair?: string };

const slow = (w: World, ms: number) => { (w.wa.opts as { slowMs: number }).slowMs = ms; };
const loopOf = async (w: World, id: string) => (await w.allRuns()).find((r) => r.id === id)!;

/** Replays the skill twice, stopping each, and returns the next run an order for it starts. */
async function twoReplaysThenOrder(w: World, subId: string) {
  const runs: string[] = [];
  for (let i = 0; i < 2; i++) {
    const r = await runSkill(w, subId, WA);
    assert.equal((await loopOf(w, r!.id)).status, "needs_repair", `replay ${i + 1} needs repair`);
    runs.push(r!.id);
    await w.human.action({ type: "run_stop", runId: r!.id }).catch(() => undefined);
  }
  await w.human.say(ELSE);
  return { runs, next: (await lastRun(w))! };
}

scenario("relearn2:a-blank-page-twice-does-not-relearn", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  slow(w, BLANK_FOR_MS);
  const { runs, next } = await twoReplaysThenOrder(w, sub.id);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).repairWhy, "page_loading", "the cant_read hand-over marks the run");
  assert.equal(next.mode, "replay", "two blank-page replays: the skill is replayed again, not learned again");
});

scenario("relearn2:a-broken-step-twice-relearns", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat";
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
  const { runs, next } = await twoReplaysThenOrder(w, sub.id);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).repairWhy, undefined, "a real failure is never marked");
  assert.equal(next.mode, "training", "two real repairs: learn again");
});
