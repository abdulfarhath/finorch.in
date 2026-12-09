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

const broken = (w: World) => {
  (w.wa.opts as { searchLabel: string }).searchLabel = "Find a chat"; // the saved search box is gone
  w.model.use({ act: () => ({ op: "BLOCKED", reason: "no element fits" }), explore_act: () => ({ op: "STUCK", reason: "no element fits" }) });
};

/** Replays the skill once per entry (page blank or loaded), stopping each run; then the order for it. */
async function replaysThenOrder(w: World, subId: string, pages: readonly ("blank" | "real")[]) {
  const runs: string[] = [];
  for (const page of pages) {
    slow(w, page === "blank" ? BLANK_FOR_MS : 0);
    const r = await runSkill(w, subId, WA);
    assert.equal((await loopOf(w, r!.id)).status, "needs_repair", `${page} replay needs repair`);
    runs.push(r!.id);
    await w.human.action({ type: "run_stop", runId: r!.id });
    assert.equal((await loopOf(w, r!.id)).status, "stopped", `${page} replay stopped`);
  }
  await w.human.say(ELSE);
  return { runs, next: (await lastRun(w))! };
}

scenario("relearn2:a-blank-page-twice-does-not-relearn", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  broken(w);
  const { runs, next } = await replaysThenOrder(w, sub.id, ["blank", "blank"]);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).repairWhy, "page_loading", "the cant_read hand-over marks the run");
  assert.equal(next.mode, "replay", "two blank-page replays: the skill is replayed again, not learned again");
});

scenario("relearn2:a-page-that-never-loads-three-times-relearns", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  const { runs, next } = await replaysThenOrder(w, sub.id, ["blank", "blank", "blank"]);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).needsRepair, "s01", "a stopped blank run still counts as a step it could not do");
  assert.equal(next.mode, "training", "an empty-shell site that never loads is learned again");
});

scenario("relearn2:a-broken-step-twice-relearns", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  broken(w);
  const { runs, next } = await replaysThenOrder(w, sub.id, ["real", "real"]);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).repairWhy, undefined, "a real failure is never marked");
  assert.equal(next.mode, "training", "two real repairs: learn again");
});

scenario("relearn2:real-and-blank-replays-mixed-still-relearn", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  broken(w);
  const { next } = await replaysThenOrder(w, sub.id, ["blank", "real", "blank", "real"]);
  assert.equal(next.mode, "training", "the two real failures count although blank-page runs sit between and before them");
});

scenario("relearn2:a-loaded-error-page-with-one-control-is-a-real-failure", { invariants: false }, async (w) => {
  await waOrder(w, WA, { save: "message a contact" });
  const sub = await savedSubagent(w);
  broken(w);
  const load = w.browser.load.bind(w.browser);
  // An error page: the chat shell never shows, one "Reload" control is all there is through the whole back-off (few_ok).
  w.browser.load = async (tab, url, method, body) => {
    await load(tab, url, method, body);
    tab.document.body.insertAdjacentHTML("beforeend", "<button>Reload</button>");
  };
  const { runs, next } = await replaysThenOrder(w, sub.id, ["blank", "blank"]);
  for (const id of runs) assert.equal(((await loopOf(w, id)).loopState as Loop).repairWhy, undefined, "one control that stayed one is no loading page");
  assert.equal(next.mode, "training", "two error-page replays count");
});
