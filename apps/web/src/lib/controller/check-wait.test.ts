import assert from "node:assert/strict";
import { test } from "node:test";
import { checkWait, notYet, waitFacts } from "./check-wait";
import { deriveState } from "./state";

test("D-core2-2d (step 4): checkWait is ok for every wait today (the current [done]); waitFacts names run, gate, page", async () => {
  for (const kind of ["LOGIN", "OTP", "CAPTCHA", "SUBMIT", "PAYMENT"]) {
    const s = deriveState({ run: { id: "r1", mode: "replay", status: "waiting_human", openGate: { id: "g1", kind } }, parkedRunId: null });
    const f = waitFacts(s)!;
    assert.deepEqual(f.run, { id: "r1", mode: "replay" });
    assert.deepEqual(f.gate, { id: "g1", kind });
    assert.deepEqual(await checkWait(f), { ok: true });
  }
  assert.equal(waitFacts(deriveState({ run: null, parkedRunId: null })), null, "no run: nothing to check");
  assert.deepEqual(notYet("not yet"), { ok: false, notYet: "not yet" });
});
