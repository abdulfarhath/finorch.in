// Panel feature 5: the side panel's checklist. A tick shows only after a tab read (a snapshot the worker sent),
// never from the agent's words; counts, "Updated", "Waiting for you", the spinner, grey circles and the red cross.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { planProgress, type PlanProgress } from "@orchesh/shared";
import { barView, onPlanFrame, onTabCheck, type Bar } from "./progress.ts";

const RUN = "00000000-0000-4000-8000-000000000005";
const PLAN = ["Open WhatsApp", "Search for the contact", "Type the message", "You press Send"];
const plan = (done: number, wait: Parameters<typeof planProgress>[2] = { kind: "working" }): PlanProgress => planProgress(PLAN, done, wait)!;
const time = (ms: number) => `t${ms}`;
const running = { runId: RUN, phase: "running" as const };

test("a tick shows only after a tab read since the frame before", () => {
  let b: Bar | undefined = onPlanFrame(undefined, RUN, plan(1));
  assert.equal(b.shown, 0, "a frame with no tab read of ours: no tick");
  b = onTabCheck(b, RUN, 1000);
  b = onPlanFrame(b, RUN, plan(1));
  assert.equal(b.shown, 1, "the tab was read, then the server ticked: the tick shows");
  b = onPlanFrame(b, RUN, plan(2));
  assert.equal(b.shown, 1, "a second frame with no tab read in between (the agent's claim): no new tick");
  b = onTabCheck(b, RUN, 2000);
  b = onPlanFrame(b, RUN, plan(2));
  assert.equal(b.shown, 2);
  b = onPlanFrame(b, RUN, plan(1));
  assert.equal(b.shown, 1, "an un-tick (a step to do again) shows at once");
});

test("the agent's words never tick: repeated frames with no tab read keep the count, whatever they say", () => {
  let b: Bar = onTabCheck(undefined, RUN, 1);
  b = onPlanFrame(b, RUN, plan(1));
  for (let i = 0; i < 5; i++) b = onPlanFrame(b, RUN, plan(4, { kind: "idle" }));
  assert.equal(b.shown, 1);
  assert.equal(barView(b, running, { hold: false, time })!.count, "1 of 4 steps");
});

test("another run's bar starts again", () => {
  const b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, plan(1));
  const other = onPlanFrame(b, "another-run", plan(2));
  assert.deepEqual([other.runId, other.shown, other.checks], ["another-run", 0, 0]);
});

test("the view: ticks, spinner, grey circles, X of Y steps, Updated <time>", () => {
  const b = onPlanFrame(onTabCheck(undefined, RUN, 5000), RUN, plan(1));
  const v = barView(b, running, { hold: false, time })!;
  assert.deepEqual(v.rows.map((r) => r.state), ["done", "now", "todo", "todo"]);
  assert.deepEqual(v.rows.map((r) => r.word), ["done", "working on it", "not started", "not started"]);
  assert.equal(v.count, "1 of 4 steps");
  assert.equal(v.updated, "Updated t5000");
  assert.equal(v.waiting, undefined);
  assert.equal(barView(onPlanFrame(undefined, RUN, plan(0)), running, { hold: false, time })!.updated, undefined, "no tab read yet: no Updated line");
});

test("a tick the server gave but no tab read confirmed yet shows as being checked, not done", () => {
  let b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, plan(1));
  b = onPlanFrame(b, RUN, plan(3));
  assert.deepEqual(barView(b, running, { hold: false, time })!.rows.map((r) => r.state), ["done", "now", "todo", "you"]);
});

test("Waiting for you: a gate, a human step, a pause or the user has control", () => {
  const b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, plan(2));
  for (const [hold, phase] of [[true, "running"], [false, "taken_over"], [false, "paused"], [false, "stuck"]] as const) {
    const v = barView(b, { runId: RUN, phase }, { hold, time })!;
    assert.equal(v.rows[2]!.state, "you", `${phase} ${hold}`);
    assert.equal(v.waiting, "Waiting for you");
  }
});

test("a failed step: red cross with its short reason, even while the run waits for the user", () => {
  const b = onPlanFrame(onTabCheck(undefined, RUN, 1), RUN, plan(1, { kind: "fail", why: "tried 3 times" }));
  const v = barView(b, { runId: RUN, phase: "stuck" }, { hold: false, time })!;
  assert.deepEqual(v.rows[1], { text: "Search for the contact", state: "fail", why: "tried 3 times", word: "failed" });
});

test("no plan, or the view of another run: no checklist", () => {
  assert.equal(barView(undefined, running, { hold: false, time }), null);
  assert.equal(barView(onTabCheck(undefined, RUN, 1), running, { hold: false, time }), null);
  assert.equal(barView(onPlanFrame(undefined, RUN, plan(1)), { runId: "x", phase: "running" }, { hold: false, time }), null);
});

test("the worker counts a tab read only where it sends a snapshot, and takes the checklist from the progress frame", () => {
  const bg = readFileSync(new URL("./background.ts", import.meta.url), "utf8");
  const reads = [...bg.matchAll(/onTabCheck\(/g)].length;
  assert.equal(reads, 1, "one place counts a tab read");
  const at = bg.indexOf("onTabCheck(");
  const fn = bg.lastIndexOf("\nasync function ", at);
  assert.match(bg.slice(fn, fn + 60), /async function afterSnapshot\(/, "and it is the snapshot sender");
  assert.match(bg, /if \(plan\) void updateBar\(\(b\) => onPlanFrame\(b, run_id, plan\)\)/);
});
