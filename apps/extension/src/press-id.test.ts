import assert from "node:assert/strict";
import { test } from "node:test";
import { zClientFrame } from "@orchesh/shared";
import { withPressId } from "./press-id.ts";

test("D-rev24 (1): a user press gets one id; a resend keeps it; a new press gets a new one", () => {
  const a = withPressId({ t: "control" as const, action: "stop" as const });
  const b = withPressId({ t: "control" as const, action: "stop" as const });
  assert.ok("press_id" in a && "press_id" in b);
  assert.notEqual((a as { press_id: string }).press_id, (b as { press_id: string }).press_id, "a second press is a new event");
  assert.equal(withPressId(a), a, "the outbox resend keeps the frame (and its id) as stored");
  assert.ok(zClientFrame.safeParse({ ...a, run_id: "r", seq: 1 }).success, "the frame passes the contract");
  const snap = { t: "snapshot" as const };
  assert.equal(withPressId(snap), snap, "data frames carry no press id");
});
