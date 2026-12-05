/**
 * loop 9.7 (brief 2.6): one live line per run that updates in place, on Home and in the side panel.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { liveLineText, liveLines, type LiveLine } from "./live-line.ts";

test("progress reducer keeps one line per run", () => {
  let s: readonly LiveLine[] = [];
  s = liveLines(s, { type: "status", runId: "a", status: "running", line: "Step 1 of about 6: open the site" });
  s = liveLines(s, { type: "status", runId: "a", status: "running", line: "Step 2 of about 6: fill the table" });
  assert.deepEqual(s, [{ runId: "a", status: "running", line: "Step 2 of about 6: fill the table" }]);
  s = liveLines(s, { type: "status", runId: "b", status: "running", line: "Step 1" });
  s = liveLines(s, { type: "status", runId: "a", status: "paused", line: "Step 2 of about 6: fill the table" });
  assert.deepEqual(s.map((l) => l.runId), ["a", "b"]);
  assert.equal(s[0]?.status, "paused");
  s = liveLines(s, { type: "dispatch", runId: "b" });
  assert.equal(s.length, 2);
  s = liveLines(s, { type: "end", runId: "a" });
  assert.deepEqual(s.map((l) => l.runId), ["b"]);
});

test("a repeated line returns the same state (no re-render)", () => {
  const s = liveLines([], { type: "status", runId: "a", status: "running", line: "Step 1" });
  assert.equal(liveLines(s, { type: "status", runId: "a", status: "running", line: "Step 1" }), s);
});

test("line text matches on web and in the side panel", () => {
  assert.equal(liveLineText({ done: 1, expected: 6, step: "fill the table" }), "Step 2 of about 6: fill the table");
  assert.equal(liveLineText({ done: 1, expected: null, step: "fill the table" }), "Step 2: fill the table");
  assert.equal(liveLineText({ done: 0, expected: 6 }), "Step 1 of about 6");
});

// M9 H6: the run card and the panel count the step from the same number (run_steps with ok = true).
import { runStatusLine, stepNoOf } from "./live-line.ts";

test("H6: step number = steps done + 1, the same for the panel line and the run card", () => {
  assert.equal(stepNoOf(2), 3);
  assert.equal(stepNoOf(0), 1);
  assert.equal(stepNoOf(-1), 1);
  assert.ok(liveLineText({ done: 2, expected: 10 }).startsWith(`Step ${stepNoOf(2)} `));
  assert.match(runStatusLine("waiting_human", 2), new RegExp(`step ${stepNoOf(2)}$`));
});

test("H6: one small status line per run state", () => {
  assert.equal(runStatusLine("running", 2), "working · step 3");
  assert.equal(runStatusLine("queued", 0), "working · step 1");
  assert.equal(runStatusLine("waiting_human", 1), "your turn · step 2");
  assert.equal(runStatusLine("ready_to_submit", 4), "your turn · step 5");
  assert.equal(runStatusLine("paused", 1), "paused · step 2");
  assert.equal(runStatusLine("done", 5), "done");
  assert.equal(runStatusLine("failed", 1), "failed");
  assert.equal(runStatusLine("stopped", 1), "stopped");
});
