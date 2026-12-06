/**
 * SPEC-3 M13.1 (D-evid1): evidence limit = per run (1 screenshot + 1 receipt) + one thumbnail per saved step. The step
 * id is optional. No database: a pg-proxy drizzle client answers the two reads from in-memory rows.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import type { Tx } from "@orchesh/db";
import { evidenceSlotFree } from "./evidence";

const RUN = "0190a000-0000-7000-8000-000000000051";
type Ev = { kind: "screenshot" | "receipt"; stepId: string | null };

/** `saved`: run_steps.saved_step_id of the run's ok steps; `rows`: the run's evidence rows. */
function fakeTx(saved: string[], rows: Ev[]): Tx {
  return drizzle(async (sql, params) => {
    const q = sql.toLowerCase();
    if (q.includes(`from "run_steps"`)) return { rows: saved.map((s) => [s]) };
    if (q.includes(`from "evidence"`)) {
      const kind = params.find((p) => p === "screenshot" || p === "receipt");
      return { rows: rows.filter((r) => r.kind === kind).map((r) => [r.stepId]) };
    }
    throw new Error(`unexpected query: ${sql}`);
  }) as unknown as Tx;
}

test("M13.1: an empty run has room for one screenshot (no step id) and one receipt", async () => {
  const tx = fakeTx([], []);
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", null), true);
  assert.equal(await evidenceSlotFree(tx, RUN, "receipt", null), true);
});

test("M13.1: the run-level screenshot and receipt are one each", async () => {
  const tx = fakeTx(["s01"], [{ kind: "screenshot", stepId: null }, { kind: "receipt", stepId: null }]);
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", null), false);
  assert.equal(await evidenceSlotFree(tx, RUN, "receipt", null), false);
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", "s01"), true, "a saved step still has its own thumbnail slot");
});

test("M13.1: one thumbnail per saved step, not counted against the run-level screenshot", async () => {
  const tx = fakeTx(["s01", "s02"], [{ kind: "screenshot", stepId: "s01" }]);
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", "s01"), false, "s01 already has its thumbnail");
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", "s02"), true);
  assert.equal(await evidenceSlotFree(tx, RUN, "screenshot", null), true, "the before-submit slot is still free");
});

test("M13.1: a step id the run did not save takes the run-level slot, and only once", async () => {
  assert.equal(await evidenceSlotFree(fakeTx(["s01"], []), RUN, "screenshot", "s09"), true);
  assert.equal(await evidenceSlotFree(fakeTx(["s01"], [{ kind: "screenshot", stepId: "s09" }]), RUN, "screenshot", null), false);
  assert.equal(await evidenceSlotFree(fakeTx(["s01"], [{ kind: "screenshot", stepId: "s09" }]), RUN, "screenshot", "s09"), false);
});
