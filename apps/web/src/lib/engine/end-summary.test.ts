// M12 J11: the facts of the end sentence: what was done, and about how many tokens the next run takes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { doneSteps, replayEstimate, REPLAY_TOKENS_PER_STEP } from "./end-summary";

test("J11 replayEstimate: the subagent's own replays first, else a small share per step (gates cost nothing)", () => {
  assert.equal(replayEstimate(312.4, []), 312);
  assert.equal(replayEstimate(0, [{ gate: null }]), 0);
  assert.equal(replayEstimate(null, [{ gate: null }, { gate: null }, { gate: "SUBMIT" }]), 2 * REPLAY_TOKENS_PER_STEP);
  assert.equal(replayEstimate(undefined, []), 0);
});

test("J11 doneSteps: AI steps, the user's own steps and gates, in order", () => {
  assert.deepEqual(doneSteps([
    { intent: "open web.whatsapp.com", by: "ai" },
    { intent: "click Send", by: "you" },
    { intent: "you: submit", gate: "SUBMIT", by: "gate" },
    { intent: "search chinnu" },
  ]), [
    { text: "open web.whatsapp.com", by: "ai" },
    { text: "click Send", by: "you" },
    { text: "you: submit", by: "gate", gate: "SUBMIT" },
    { text: "search chinnu", by: "ai" },
  ]);
});
