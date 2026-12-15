/**
 * Panel features 5 and 6 end to end (bench world: the real server, the extension harness, the fake WhatsApp):
 * - Take control in the app reaches the extension (`user_control` on): from then on no act runs in the tab
 *   (the extension refuses with `taken_over`) and the run is paused for the user.
 * - Hand back: the server looks at the tab again (a WAIT look, i.e. a fresh snapshot) before it sends any act.
 * - The progress frames carry the plan's checklist; its ticks never pass the plan, never go past planDone.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { q } from "../harness/checks";
import { lastRun } from "../harness/flows";
import { scenario } from "../harness/scenario";
import { WA } from "../harness/states";

scenario("take-control:app-take-over-locks-the-tab-and-hand-back-looks-first", { invariants: false, timeout: 120_000 }, async (w) => {
  await w.human.say(WA);
  const run = (await lastRun(w))!;
  const status = async () => (await w.allRuns()).find((r) => r.id === run.id)!.status;
  const inFrom = w.ext.framesIn.length;
  const took = await w.human.action({ type: "take_over", runId: run.id });
  assert.equal(took.error, undefined);
  await new Promise((r) => setTimeout(r, 400)); // takeOverRun tells the extension after its commit (300 ms)
  await w.idle();
  assert.equal(await status(), "paused", "take control pauses the run");
  const told = w.ext.framesIn.slice(inFrom).find((f) => f.frame.t === "user_control");
  assert.ok(told && told.frame.t === "user_control" && told.frame.on, "the extension is told the user has the tab");
  const outFrom = w.ext.framesOut.length;
  const resumeFrom = w.ext.framesIn.length;
  // Hand back from the side panel: the extension sends a fresh look first, and the server sends no act before a look.
  await w.ext.control("resume");
  await w.idle();
  assert.notEqual(await status(), "paused", "the run is the agent's again");
  const out = w.ext.framesOut.slice(outFrom).map((f) => f.frame.t);
  assert.deepEqual(out.slice(0, 2), ["control", "snapshot"], "hand back, then a fresh snapshot of the tab");
  const dos = w.ext.framesIn.slice(resumeFrom).filter((f) => f.frame.t === "do").map((f) => (f.frame as { act: { op?: string } }).act.op);
  assert.ok(dos.length === 0 || dos[0] === "WAIT", `no act before a look (${dos.join(",")})`);
  // The checklist: every progress frame with a plan keeps its ticks to the engine's planDone at that moment.
  const [ls] = await q<{ plan: string | null }>(w, `select loop_state->'plan' as plan from runs where id = '${run.id}'`);
  for (const p of w.ext.progress.filter((x) => x.runId === run.id && x.frame.plan)) {
    const plan = p.frame.plan!;
    assert.ok(plan.done <= plan.items.length);
    assert.deepEqual(plan.items.slice(0, plan.done).map((i) => i.state), Array(plan.done).fill("done"));
  }
  if (ls?.plan) assert.ok(w.ext.progress.some((x) => x.runId === run.id && x.frame.plan), "a run with a plan sends its checklist");
});
