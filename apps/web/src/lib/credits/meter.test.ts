import { test } from "node:test";
import assert from "node:assert/strict";
import { creditCheck, creditsOn, platformKeyOn } from "./meter";
import type { Tx } from "@orchesh/db";

test("FINORCH_CREDITS: on / 1 / true turn metering on; anything else (unset included) is off", () => {
  for (const v of ["on", "1", "true", "ON", " true "]) assert.equal(creditsOn(v), true, v);
  for (const v of [undefined, "", "off", "0", "false", "yes", "enabled"]) assert.equal(creditsOn(v), false, String(v));
});

test("D1: FINORCH's own key counts only when it is set (its value is never looked at)", () => {
  assert.equal(platformKeyOn(undefined), false, "absent = everyone is BYOK");
  assert.equal(platformKeyOn("   "), false);
  assert.equal(platformKeyOn("x"), true);
});

test("flag off: the AI call check asks nothing and reads nothing", async () => {
  const before = process.env.FINORCH_CREDITS;
  delete process.env.FINORCH_CREDITS;
  try {
    const tx = new Proxy({}, { get: () => { throw new Error("no query with the flag off"); } }) as unknown as Tx;
    assert.deepEqual(await creditCheck(tx, "run-1"), {});
  } finally { if (before !== undefined) process.env.FINORCH_CREDITS = before; }
});
