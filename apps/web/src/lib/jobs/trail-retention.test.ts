/**
 * Lane rules #11: the retention job deletes trail rows older than each user's `trailRetentionDays` (default 90;
 * 0 = only while the run exists). Runs on the bench PGlite (all real migrations, the jobs role).
 */
import "../../bench/harness/env";
import assert from "node:assert/strict";
import { test } from "node:test";
import { runTrail, sql } from "@orchesh/db";
import { world } from "../../bench/harness/world";
import { deleteExpiredTrails } from "./retention";

test("old trail rows go by the user's setting; 0 keeps them; the run's newer rows stay", async () => {
  const w = await world();
  try {
    const u = w.user.id;
    const mk = async (settings: string) => {
      await w.db.owner.execute(sql`update users set settings = settings || ${settings}::jsonb where id = ${u}`);
    };
    const sess = (await w.db.owner.execute(sql`insert into work_sessions (id, user_id, title, bind_salt) values (gen_random_uuid(), ${u}, 't', 's') returning id`)).rows[0] as { id: string };
    const run = (await w.db.owner.execute(sql`insert into runs (id, user_id, session_id, mode) values (gen_random_uuid(), ${u}, ${sess.id}, 'prepare') returning id`)).rows[0] as { id: string };
    const put = (seq: number, daysAgo: number) => w.db.owner.execute(sql`insert into run_trail (id, user_id, run_id, seq, action, outcome, at)
      values (gen_random_uuid(), ${u}, ${run.id}, ${seq}, 'CLICK', 'ok', now() - make_interval(days => ${daysAgo}))`);
    const count = async () => Number(((await w.db.owner.execute(sql`select count(*)::int as n from run_trail where run_id = ${run.id}`)).rows[0] as { n: number }).n);
    await put(1, 200); await put(2, 50); await put(3, 1);
    assert.equal(await deleteExpiredTrails(w.db.jobs), 1, "default 90 days: the 200-day row goes");
    assert.equal(await count(), 2);
    await mk('{"trailRetentionDays": 30}');
    assert.equal(await deleteExpiredTrails(w.db.jobs), 1, "30 days: the 50-day row goes");
    await mk('{"trailRetentionDays": 0}');
    await put(4, 900);
    assert.equal(await deleteExpiredTrails(w.db.jobs), 0, "0: nothing is deleted by age");
    assert.equal(await count(), 2);
    // An absurd stored value must not break the job (the int cast would overflow): it counts as "not set" (default 90).
    await mk('{"trailRetentionDays": "99999999999"}');
    await put(5, 200);
    assert.equal(await deleteExpiredTrails(w.db.jobs), 2, "a 11-digit setting is ignored, the default applies");
    void runTrail;
  } finally {
    await w.close();
  }
});
