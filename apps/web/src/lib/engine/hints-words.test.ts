// 9 Dec (owner tests): code's own words never claim work while the run waits, and say what a correction changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { correctedWords, STILL_WORKING_WORDS, stillWorkingWords } from "./hints";

test("brain-never-claims-working-while-waiting: only a running run says it is on the step", () => {
  assert.equal(stillWorkingWords({ status: "running" }), STILL_WORKING_WORDS);
  assert.equal(stillWorkingWords({ status: "queued" }), STILL_WORKING_WORDS);
  for (const status of ["waiting_human", "paused", "ready_to_submit"]) {
    assert.ok(!/on this step now/i.test(stillWorkingWords({ status, phase: "away" })), `${status}: no claim of working`);
    assert.match(stillWorkingWords({ status, phase: "away" }), /not working|paused/i);
  }
  assert.match(stillWorkingWords({ status: "waiting_human", phase: "away" }), /another site/);
  assert.match(stillWorkingWords({ status: "waiting_human", phase: "stuck" }), /waits for you/);
});

test("a correction: code says what changed, what was already so, and nothing for a step hint", () => {
  assert.equal(correctedWords({ changed: [{ label: "Contact", quote: "chinnu" }], same: [], redone: ["type Contact in Search"] }), "Contact is now “chinnu”. I redo: type Contact in Search.");
  assert.equal(correctedWords({ changed: [], same: [{ label: "Contact", quote: "chinnu" }], redone: [] }), "No value changed: Contact is already “chinnu”.");
  assert.equal(correctedWords({ changed: [], same: [], redone: [] }), "");
});
