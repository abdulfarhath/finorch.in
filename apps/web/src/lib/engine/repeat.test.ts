// EXT: the recipe loop, pure: the count's checks, the expansion of a loop into plain steps, an old recipe untouched.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Recipe, RecipeStep } from "@orchesh/shared";
import { REPEAT_MAX } from "./extend-types";
import { baseId, expandRepeat, iterId, loopIds, loopStepOf, repeatCountOf } from "./repeat";

const step = (id: string): RecipeStep => ({ id, intent: id, op: "CLICK", gate: null, by: "ai", target: { role: "button", label: [id] } } as unknown as RecipeStep);
const recipe = (repeat?: Recipe["repeat"]) => ({ steps: ["s01", "s02", "s03", "s04"].map(step), ...(repeat ? { repeat } : {}) }) as Pick<Recipe, "steps" | "repeat">;
const LOOP = { from: "s03", to: "s04", count: "session.repeat_count" } as const;

test("a count is a whole number 1..cap, anything else is refused and never clamped", () => {
  assert.deepEqual(repeatCountOf("3"), { ok: true, count: 3 });
  assert.deepEqual(repeatCountOf(` ${REPEAT_MAX} `), { ok: true, count: REPEAT_MAX });
  assert.deepEqual(repeatCountOf(String(REPEAT_MAX + 1)), { ok: false, why: "over_cap" });
  for (const bad of ["0", "-2", "2.5", "three", "1e3", "٣"]) assert.deepEqual(repeatCountOf(bad), { ok: false, why: "invalid" }, bad);
  for (const none of [undefined, null, "", "  "]) assert.deepEqual(repeatCountOf(none), { ok: false, why: "missing" });
});

test("a loop expands in place: iteration 1 keeps ids and bytes, the others get .rN", () => {
  const r = recipe(LOOP);
  const out = expandRepeat(r, 3);
  assert.deepEqual(out.map((s) => s.id), ["s01", "s02", "s03", "s04", "s03.r2", "s04.r2", "s03.r3", "s04.r3"]);
  assert.equal(out[2], r.steps[2], "iteration 1 is the very same step");
  assert.deepEqual(loopIds(r), ["s03", "s04"]);
  assert.deepEqual(loopStepOf(r, "s04.r3"), { base: "s04", n: 3 });
  assert.equal(loopStepOf(r, "s02"), undefined);
  assert.equal(baseId(iterId("s03", 2)), "s03");
});

test("a recipe with no loop (every old recipe) expands to its own steps array", () => {
  const r = recipe();
  assert.equal(expandRepeat(r, 5), r.steps);
  assert.deepEqual(loopIds(r), []);
});

// D-free: the cap is 1000 with free mode ON, 20 OFF (the default of every call that passes nothing).
test("D-free: the repeat cap is 1000 with free mode ON and 20 OFF", async () => {
  const { REPEAT_MAX_FREE, repeatMax } = await import("./extend-types");
  assert.equal(REPEAT_MAX_FREE, 1000);
  assert.equal(repeatMax(false), REPEAT_MAX);
  assert.equal(repeatMax(true), 1000);
  assert.deepEqual(repeatCountOf("25"), { ok: false, why: "over_cap" }, "OFF: 25 is over the cap");
  assert.deepEqual(repeatCountOf("25", true), { ok: true, count: 25 });
  assert.deepEqual(repeatCountOf("1000", true), { ok: true, count: 1000 });
  assert.deepEqual(repeatCountOf("1001", true), { ok: false, why: "over_cap" });
});
