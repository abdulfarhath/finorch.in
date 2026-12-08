/** #15: the API's run words and what the owner must do (the SQL twin is checked in api.bench.ts api-status-map-agrees). */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { ENUMS } from "@orchesh/shared";
import { requestHash } from "./idempotency";
import { API_STATUS, ownerTask } from "./status";

test("every run status has an API word; the owner's waits are needs_owner", () => {
  for (const s of ENUMS.runStatus) assert.ok(API_STATUS[s], s);
  for (const s of ["waiting_human", "ready_to_submit", "needs_repair"] as const) assert.equal(API_STATUS[s], "needs_owner");
  assert.equal(API_STATUS.stopped, "canceled");
});

test("needs_owner names the open gate, else the field check or the repair", () => {
  const at = new Date("2026-12-08T10:00:00Z");
  assert.deepEqual(ownerTask("waiting_human", { kind: "PAYMENT", openedAt: at }, at), { kind: "PAYMENT", opened_at: at.toISOString() });
  assert.equal(ownerTask("ready_to_submit", null, at)?.kind, "FIELD_CHECK");
  assert.equal(ownerTask("needs_repair", null, at)?.kind, "REPAIR");
  assert.equal(ownerTask("running", { kind: "OTP", openedAt: at }, at), null);
});

test("the idempotency hash ignores key order, not content; it is keyed (HMAC), not a plain sha256", () => {
  process.env.BETTER_AUTH_SECRET ??= "unit-test-secret-0000000000000000";
  assert.equal(requestHash("r", { a: 1, b: { c: [1, 2] } }), requestHash("r", { b: { c: [1, 2] }, a: 1 }));
  assert.notEqual(requestHash("r", { a: 1 }), requestHash("r", { a: 2 }));
  assert.notEqual(requestHash("r", { a: 1 }), requestHash("s", { a: 1 }));
  const plain = (s: string) => createHash("sha256").update(s).digest("hex");
  assert.notEqual(requestHash("r", { a: 1 }), plain(`r\n{"a":1}`), "a database copy cannot recompute it without the server key");
});
