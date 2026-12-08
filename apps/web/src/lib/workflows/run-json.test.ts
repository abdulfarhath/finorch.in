import assert from "node:assert/strict";
import { test } from "node:test";
import { doneCount, isLiveRun, runChange, runToJson, statusTone } from "./run-json.ts";
import type { WorkflowRunView } from "./types.ts";

const view = (status: WorkflowRunView["status"], blocks: WorkflowRunView["blocks"]): WorkflowRunView => ({
  id: "r1", workflowId: "w1", workflowName: "Monthly GST", version: 2, trigger: "manual", status,
  createdAt: new Date("2026-12-08T04:00:00Z"), endedAt: null, blocks,
});
const blk = (id: string, status: WorkflowRunView["blocks"][number]["status"]) => ({ id, label: `L${id}`, kind: "skill" as const, onFail: "stop" as const, status });

test("a run goes to JSON with ISO dates and keeps its blocks", () => {
  const j = runToJson({ ...view("done", [blk("ba", "done")]), endedAt: new Date("2026-12-08T04:05:00Z") });
  assert.equal(j.createdAt, "2026-12-08T04:00:00.000Z");
  assert.equal(j.endedAt, "2026-12-08T04:05:00.000Z");
  assert.equal(JSON.parse(JSON.stringify(j)).blocks[0].label, "Lba");
  assert.equal(runToJson(view("running", [])).endedAt, null);
});

test("only running and waiting runs are polled", () => {
  assert.deepEqual((["running", "waiting_owner", "done", "failed", "stopped"] as const).map(isLiveRun), [true, true, false, false, false]);
});

test("a change says the run status first, else the first block that changed, else nothing", () => {
  const a = runToJson(view("running", [blk("ba", "running"), blk("bb", "pending")]));
  const b = runToJson(view("running", [blk("ba", "done"), blk("bb", "running")]));
  assert.equal(runChange(a, b), "Lba: Done");
  assert.equal(runChange(a, a), "");
  const c = runToJson(view("failed", [blk("ba", "failed"), blk("bb", "pending")]));
  assert.equal(runChange(a, c), "Workflow: Failed");
});

test("done count counts done and skipped blocks", () => {
  const v = runToJson(view("running", [blk("a", "done"), blk("b", "skipped"), blk("c", "running"), blk("d", "pending")]));
  assert.deepEqual(doneCount(v), { done: 2, total: 4 });
});

test("tones: working live, waits for you wait, failed err, the rest muted", () => {
  assert.deepEqual(["running", "waiting_owner", "failed", "done", "pending", "skipped", "stopped"].map((s) => statusTone(s as never)), ["live", "wait", "err", "muted", "muted", "muted", "muted"]);
});
