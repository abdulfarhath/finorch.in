// D-free: the default of the switch. (The per-user read and every effect are in bench/scenarios/free-mode.bench.ts.)
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { freeDefault } from "./policy";

const was = process.env.FINORCH_FREE_DEFAULT;
afterEach(() => { if (was === undefined) delete process.env.FINORCH_FREE_DEFAULT; else process.env.FINORCH_FREE_DEFAULT = was; });

test("free mode is ON by default and OFF only when the environment says off (the bench)", () => {
  delete process.env.FINORCH_FREE_DEFAULT;
  assert.equal(freeDefault(), true);
  process.env.FINORCH_FREE_DEFAULT = "off";
  assert.equal(freeDefault(), false);
  process.env.FINORCH_FREE_DEFAULT = " OFF ";
  assert.equal(freeDefault(), false);
  process.env.FINORCH_FREE_DEFAULT = "on";
  assert.equal(freeDefault(), true);
});

test("D-fastA: FINORCH_STEP_CALLS picks one call per step or the checked steps; option A needs quality mode", async () => {
  const { oneCallSteps, setQualityFirst, setStepCalls, stepCalls, STEP_CALLS_DEFAULT } = await import("./policy");
  const env = process.env.FINORCH_STEP_CALLS;
  try {
    delete process.env.FINORCH_STEP_CALLS;
    assert.equal(stepCalls(), STEP_CALLS_DEFAULT);
    process.env.FINORCH_STEP_CALLS = " ONE ";
    assert.equal(stepCalls(), "one");
    process.env.FINORCH_STEP_CALLS = "checked";
    assert.equal(stepCalls(), "checked");
    process.env.FINORCH_STEP_CALLS = "bogus";
    assert.equal(stepCalls(), STEP_CALLS_DEFAULT, "an unknown word is the default");
    setStepCalls("one");
    setQualityFirst(true);
    assert.equal(oneCallSteps(), true);
    setQualityFirst(false);
    assert.equal(oneCallSteps(), false, "quality mode off: today's path, whatever the step switch says");
    setQualityFirst(true);
    setStepCalls("checked");
    assert.equal(oneCallSteps(), false);
  } finally {
    setStepCalls(null);
    setQualityFirst(null);
    if (env === undefined) delete process.env.FINORCH_STEP_CALLS; else process.env.FINORCH_STEP_CALLS = env;
  }
});
