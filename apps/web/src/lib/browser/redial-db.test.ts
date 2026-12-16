// D-cloudrun10: the redial token in a real database (PGlite with every migration, the app and jobs roles): issued under the
// user's RLS, claimed once on the jobs pool, only for a live task, and a claim spends every other token of the task.
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { before, test } from "node:test";
import {
  claimRedialToken, claimStartTicket, createBrowserTask, dropOtherRedialTokens, endBrowserTask, issueRedialToken, sql, uuidv7, withUser,
} from "@orchesh/db";
import { benchDb, type BenchDb } from "../../bench/harness/db";

let db: BenchDb;
let userId: string;
before(async () => {
  db = await benchDb();
  userId = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${userId}, ${`u-${userId}@bench.test`}, 'T', true)`);
});

/** A run of the user with a live task (its start ticket spent), as after the host's first dial. */
async function liveTask(): Promise<{ runId: string; taskId: string }> {
  const sess = (await db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${userId}, 't', 's') returning id`)).rows[0] as { id: string };
  const run = (await db.owner.execute(sql`insert into runs (id, user_id, session_id, mode, "where") values (gen_random_uuid(), ${userId}, ${sess.id}, 'prepare', 'server') returning id`)).rows[0] as { id: string };
  const { taskId, ticket } = await withUser(db.app, userId, (tx) => createBrowserTask(tx, { userId, runId: run.id, launcher: "local", start: { t: "start", run_id: run.id } }));
  assert.ok(await claimStartTicket(db.jobs, { ticket }));
  return { runId: run.id, taskId };
}

const tokens = async (taskId: string) => Number(((await db.owner.execute(sql`select count(*)::int as n from browser_redial_tokens where task_id = ${taskId}`)).rows[0] as { n: number }).n);

test("redial token: single use, the task's other tokens go with it; only the hash is stored", async () => {
  const { runId, taskId } = await liveTask();
  const a = await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId }));
  const b = await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId }));
  assert.equal(await tokens(taskId), 2, "an older unexpired token stays until the host acknowledges the newer one");
  const stored = (await db.owner.execute(sql`select token_hash from browser_redial_tokens where task_id = ${taskId}`)).rows.map((r) => (r as { token_hash: string }).token_hash);
  assert.ok(!stored.includes(a.token) && !stored.includes(b.token), "never the token itself");
  const got = await claimRedialToken(db.jobs, { token: a.token });
  assert.deepEqual(got && [got.taskId, got.userId, got.runId], [taskId, userId, runId], "the older one still redials (the newer one may not have reached the host)");
  assert.equal(await claimRedialToken(db.jobs, { token: a.token }), null, "spent");
  assert.equal(await claimRedialToken(db.jobs, { token: b.token }), null, "a redial spends every other token of the task");
  assert.equal(await tokens(taskId), 1);
});

test("redial token: acknowledged = the older ones go; an expired one, a malformed one or an ended task's one never claims", async () => {
  const { taskId } = await liveTask();
  const old = await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId }));
  const cur = await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId }));
  await withUser(db.app, userId, (tx) => dropOtherRedialTokens(tx, { taskId, keepId: cur.id }));
  assert.equal(await claimRedialToken(db.jobs, { token: old.token }), null, "the host has the newer one: the older one is gone");

  const past = await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId, now: new Date(Date.now() - 200_000) }));
  assert.equal(await claimRedialToken(db.jobs, { token: past.token }), null, "expired (150 s)");
  assert.equal(await claimRedialToken(db.jobs, { token: "short" }), null);

  await withUser(db.app, userId, (tx) => endBrowserTask(tx, { taskId, reason: "host_lost" }));
  assert.equal(await claimRedialToken(db.jobs, { token: cur.token }), null, "the task ended (the grace passed): no redial");
});

test("redial token: RLS keeps the table to its owner", async () => {
  const { taskId } = await liveTask();
  await withUser(db.app, userId, (tx) => issueRedialToken(tx, { userId, taskId }));
  const other = uuidv7();
  await db.owner.execute(sql`insert into users (id, email, name, email_verified) values (${other}, ${`u-${other}@bench.test`}, 'O', true)`);
  const seen = await withUser(db.app, other, (tx) => tx.execute(sql`select count(*)::int as n from browser_redial_tokens`));
  assert.equal((seen.rows[0] as { n: number }).n, 0);
});
