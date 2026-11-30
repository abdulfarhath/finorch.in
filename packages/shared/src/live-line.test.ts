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
