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
