/**
 * Lane rules #11: trailOfStep (pure mapping) and writeTrail (a trail write never aborts the caller's transaction).
 * writeTrail runs on the bench PGlite (real migrations, the RLS app role).
 */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { addTrail, runTrail, sql, withUser } from "@orchesh/db";
import { textHash } from "@orchesh/snapshot";
import type { RecipeStep } from "@orchesh/shared";
import { world } from "../../bench/harness/world";
import { appDb } from "../db";
import { trailOfStep, writeTrail } from "./trail-hook";

const step = (o: Partial<RecipeStep> & Record<string, unknown>) => ({ id: "s1", op: "CLICK", target: { role: "button", label: ["Send"] }, ...o }) as unknown as RecipeStep;
const done = { ok: true, method: "replay", failureClass: null, ms: 7 } as const;

test("trailOfStep: a label equal to a session value is left out; the value is only named", () => {
  const hashes = new Set([textHash("chinnu")]);
  const t = trailOfStep(step({ op: "TYPE", value: "session.contact", target: { role: "button", label: ["chinnu"] } }), "s1", done, hashes);
  assert.equal(t.target, null);
  assert.equal(t.valueName, "session.contact");
  assert.equal(trailOfStep(step({}), "s1", done, hashes).target, "Send", "another label stays");
  assert.equal(trailOfStep(step({ value: "chinnu" }), "s1", done).valueName, null, "a non-name is dropped");
});

test("trailOfStep: outcome and note by method and failure", () => {
  assert.equal(trailOfStep(step({}), "s1", done).outcome, "ok");
  assert.equal(trailOfStep(step({}), "s1", { ...done, ok: false, failureClass: "no_match" }).repairNote, "failure: no_match");
  assert.equal(trailOfStep(step({}), "s1", { ...done, ok: false }).outcome, "failed");
  const r = trailOfStep(step({}), "s1", { ...done, method: "repair" });
  assert.deepEqual([r.outcome, r.repairNote], ["repaired", "repaired by AI"]);
  assert.equal(trailOfStep(step({}), "s1", { ...done, method: "human" }).outcome, "human");
  assert.equal(trailOfStep(step({}), "s1", { ...done, failureClass: "Bad Class!" }).repairNote, null, "a non-code failure class is dropped");
  assert.equal(trailOfStep(undefined, "s9", done).action, "STEP");
  assert.equal(trailOfStep(step({ op: undefined, gate: "CAPTCHA" }), "s1", done).action, "GATE");
});

test("a failed trail write is swallowed: the caller's transaction goes on and commits its other writes", async () => {
  const w = await world();
  try {
    const u = w.user.id;
    const sess = (await w.db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${u}, 't', 's') returning id`)).rows[0] as { id: string };
    const run = (await w.db.owner.execute(sql`insert into runs (id, user_id, session_id, mode) values (gen_random_uuid(), ${u}, ${sess.id}, 'prepare') returning id`)).rows[0] as { id: string };
    const n = async () => Number(((await w.db.owner.execute(sql`select count(*)::int as n from run_trail where run_id = ${run.id}`)).rows[0] as { n: number }).n);
    await withUser(appDb(), u, async (tx) => {
      await writeTrail(tx, run.id, u, { action: "CLICK", outcome: "ok" });
    });
    assert.equal(await n(), 1);
    await withUser(appDb(), u, async (tx) => {
      await writeTrail(tx, run.id, u, { action: "CLICK", outcome: "ok" });
      // Force a database error inside the savepoint: a user id that RLS refuses.
      await writeTrail(tx, run.id, "00000000-0000-4000-8000-000000000000", { action: "CLICK", outcome: "ok" });
      await writeTrail(tx, run.id, u, { action: "TYPE", outcome: "ok", valueName: "chinnu" }); // refused by the guard
      await writeTrail(tx, run.id, u, { action: "CLICK", outcome: "failed" }); // the transaction is still usable
    });
    assert.equal(await n(), 3, "the good rows of the same transaction committed; the two bad ones were skipped");
    const seqs = (await w.db.owner.select({ seq: runTrail.seq }).from(runTrail).where(sql`${runTrail.runId} = ${run.id}`)).map((r) => r.seq).sort();
    assert.deepEqual(seqs, [1, 2, 3]);
  } finally {
    await w.close();
  }
});

// Note: PGlite runs one query at a time, so this cannot prove the advisory lock; it proves max+1 gives distinct seq.
test("two writers of one run get distinct seq numbers (advisory lock + max+1)", async () => {
  const w = await world();
  try {
    const u = w.user.id;
    const sess = (await w.db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${u}, 't', 's') returning id`)).rows[0] as { id: string };
    const run = (await w.db.owner.execute(sql`insert into runs (id, user_id, session_id, mode) values (gen_random_uuid(), ${u}, ${sess.id}, 'prepare') returning id`)).rows[0] as { id: string };
    await Promise.all([
      withUser(appDb(), u, (tx) => addTrail(tx, run.id, u, { action: "CLICK", outcome: "ok" })),
      withUser(appDb(), u, (tx) => addTrail(tx, run.id, u, { action: "GATE", outcome: "gate" })),
      withUser(appDb(), u, (tx) => addTrail(tx, run.id, u, { action: "TYPE", outcome: "ok" })),
    ]);
    const seqs = (await w.db.owner.select({ seq: runTrail.seq }).from(runTrail).where(sql`${runTrail.runId} = ${run.id}`)).map((r) => r.seq).sort();
    assert.deepEqual(seqs, [1, 2, 3]);
  } finally {
    await w.close();
  }
});

const denied = (e: unknown) => /permission denied/.test(String((e as { cause?: unknown }).cause ?? e));

test("the app role can read and append trail rows but not change or delete them; deleting the run removes them", async () => {
  const w = await world();
  try {
    const u = w.user.id;
    const sess = (await w.db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${u}, 't', 's') returning id`)).rows[0] as { id: string };
    const run = (await w.db.owner.execute(sql`insert into runs (id, user_id, session_id, mode) values (gen_random_uuid(), ${u}, ${sess.id}, 'prepare') returning id`)).rows[0] as { id: string };
    await withUser(appDb(), u, (tx) => addTrail(tx, run.id, u, { action: "CLICK", outcome: "ok" }));
    await assert.rejects(() => withUser(appDb(), u, (tx) => tx.update(runTrail).set({ outcome: "failed" })), denied);
    await assert.rejects(() => withUser(appDb(), u, (tx) => tx.delete(runTrail)), denied);
    await w.db.owner.execute(sql`delete from runs where id = ${run.id}`);
    const left = Number(((await w.db.owner.execute(sql`select count(*)::int as n from run_trail where run_id = ${run.id}`)).rows[0] as { n: number }).n);
    assert.equal(left, 0, "the cascade removed the rows");
  } finally {
    await w.close();
  }
});
