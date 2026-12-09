/** #15: the API's run words and what the owner must do (the SQL twin is checked in api.bench.ts api-status-map-agrees). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { ENUMS } from "@orchesh/shared";
import { requestHash } from "./idempotency";
import { API_STATUS, apiStatusOf, ownerTask, submitOwed, workflowApiStatus } from "./status";

test("every run status has an API word; the owner's waits are needs_owner", () => {
  for (const s of ENUMS.runStatus) assert.ok(API_STATUS[s], s);
  for (const s of ["waiting_human", "ready_to_submit", "needs_repair"] as const) assert.equal(API_STATUS[s], "needs_owner");
  assert.equal(API_STATUS.stopped, "canceled");
});

test("needs_owner names the open gate, else the field check or the repair", () => {
  const at = new Date("2026-12-08T10:00:00Z");
  assert.deepEqual(ownerTask("needs_owner", "waiting_human", { kind: "PAYMENT", openedAt: at }, at), { kind: "PAYMENT", opened_at: at.toISOString() });
  assert.equal(ownerTask("needs_owner", "ready_to_submit", null, at)?.kind, "FIELD_CHECK");
  assert.equal(ownerTask("needs_owner", "needs_repair", null, at)?.kind, "REPAIR");
  assert.equal(ownerTask("running", "running", { kind: "OTP", openedAt: at }, at), null);
});

test("D-integ-api: a government run is never done before the owner's own Submit is recorded", () => {
  const at = new Date("2026-12-09T10:00:00Z");
  const owed = submitOwed({ govSubmitOwed: true, ownerSubmitAt: null });
  assert.equal(owed, true);
  assert.equal(apiStatusOf("done", owed), "needs_owner", "done without the owner's Submit is needs_owner");
  assert.equal(ownerTask(apiStatusOf("done", owed), "done", null, at)?.kind, "SUBMIT", "the owner's task is the Submit");
  for (const s of ENUMS.runStatus) if (s !== "done") assert.equal(apiStatusOf(s, owed), API_STATUS[s], `${s} keeps its word`);
  assert.equal(submitOwed({ govSubmitOwed: true, ownerSubmitAt: at }), false, "the owner's Submit is recorded");
  assert.equal(apiStatusOf("done", submitOwed({ govSubmitOwed: true, ownerSubmitAt: at })), "done");
  assert.equal(apiStatusOf("done", submitOwed({ govSubmitOwed: false, ownerSubmitAt: null })), "done", "a non-government run is done as before");
  assert.equal(workflowApiStatus("done", true), "needs_owner", "a workflow with a skill run that owes the Submit is not done");
  assert.equal(workflowApiStatus("done", false), "done");
  assert.equal(workflowApiStatus("waiting_owner", false), "needs_owner");
  assert.equal(workflowApiStatus("stopped", false), "canceled");
  // D-integ-review1 (M2): an owed government Submit is needs_owner whatever the workflow's own status (never a terminal failure to retry).
  for (const s of ["running", "waiting_owner", "done", "failed", "stopped"] as const) assert.equal(workflowApiStatus(s, true), "needs_owner", `${s} + owed`);
  assert.equal(workflowApiStatus("failed", false), "failed");
});

test("the idempotency hash ignores key order, not content; it is keyed (HMAC), not a plain sha256", () => {
  process.env.BETTER_AUTH_SECRET ??= "unit-test-secret-0000000000000000";
  assert.equal(requestHash("r", { a: 1, b: { c: [1, 2] } }), requestHash("r", { b: { c: [1, 2] }, a: 1 }));
  assert.notEqual(requestHash("r", { a: 1 }), requestHash("r", { a: 2 }));
  assert.notEqual(requestHash("r", { a: 1 }), requestHash("s", { a: 1 }));
  const plain = (s: string) => createHash("sha256").update(s).digest("hex");
  assert.notEqual(requestHash("r", { a: 1 }), plain(`r\n{"a":1}`), "a database copy cannot recompute it without the server key");
});
