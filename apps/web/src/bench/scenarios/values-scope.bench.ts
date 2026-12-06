/**
 * CORE2-1 (SPEC-5 §5.1 V-2..V-6): the value scopes on the real database (PGlite, real migrations, RLS as the user).
 * Resolution when a step needs `session.x`: the run's own value, then the recipe default, then the profile value, then
 * nothing (the caller asks). Built-ins `session.run_id` / `session.today` are code's. A retry copies the source run's
 * values (source `copied`); nothing writes a run value into the profile.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  bindHash, copyRunValues, createWorkSession, forgetProfileValue, profileBindHashes, putProfileValue, putRunValue, putSessionValue,
  readProfileValueForTyping, readRunValueForTyping, runValueRows, withUser,
} from "@orchesh/db";
import { appDb } from "@/lib/db";
import { saveProfileValues } from "@/lib/sessions";
import { q, subagentOf } from "../harness/checks";
import { lastCard, lastRun, runSkill, waOrder } from "../harness/flows";
import { scenario } from "../harness/scenario";

const WA = "message chinnu saying hi on whatsapp";

scenario("values:resolution-run-default-profile-ask", { world: { values: { "session.pan": { value: "ABCPE1234F", label: "PAN" } } } }, async (w) => {
  const a = (await waOrder(w, WA))!;
  await waOrder(w, "message husn saying hello on whatsapp");
  const b = (await lastRun(w))!;
  assert.notEqual(a.id, b.id);
  await withUser(appDb(), w.user.id, async (tx) => {
    const read = async (runId: string, name: string, defaults?: Map<string, string>) =>
      (await readRunValueForTyping(tx, runId, name, defaults ? { defaults } : {}))?.value ?? null;
    // V-2: each run reads its own order's values, never the other's.
    const typedA = (await runValueRows(tx, a.id)).filter((r) => r.scope === "run").map((r) => r.name);
    assert.ok(typedA.length >= 2, `run A holds its own values: ${typedA.join(", ")}`);
    const valuesA = await Promise.all(typedA.map((n) => read(a.id, n)));
    const valuesB = await Promise.all(typedA.map((n) => read(b.id, n)));
    assert.deepEqual(valuesA.filter(Boolean).sort(), ["chinnu", "hi"]);
    assert.ok(!valuesB.some((v) => v === "chinnu" || v === "hi"), "run B never reads run A's values");
    // V-3: run value > recipe default > profile value > nothing.
    const contact = typedA.find((n) => (valuesA[typedA.indexOf(n)] ?? "") === "chinnu")!;
    assert.equal(await read(a.id, contact, new Map([[contact, "default contact"]])), "chinnu", "the run's own value wins over a default");
    assert.equal(await read(a.id, "session.company", new Map([["session.company", "Fakecorp"]])), "Fakecorp", "a default when the run has none");
    assert.equal(await read(a.id, "session.pan"), "ABCPE1234F", "the profile value when the run has none");
    assert.equal(await read(a.id, "session.pan", new Map([["session.pan", "ABCPF9999K"]])), "ABCPF9999K", "the default wins over the profile");
    await putRunValue(tx, { userId: w.user.id, runId: a.id, name: "session.pan", value: "ABCPT4321Q", source: "you" });
    assert.equal(await read(a.id, "session.pan"), "ABCPT4321Q", "the run's own value wins over the profile");
    assert.equal(await read(b.id, "session.pan"), "ABCPE1234F", "another run still reads the profile");
    assert.equal(await read(a.id, "session.nothing_here"), null, "no value anywhere: the caller asks");
    // V-6: built-ins come from code.
    assert.equal(await read(a.id, "session.run_id"), a.id);
    assert.match((await read(a.id, "session.today"))!, /^\d{4}-\d{2}-\d{2}$/);
    await assert.rejects(putRunValue(tx, { userId: w.user.id, runId: a.id, name: "session.today", value: "2026-01-01", source: "you" }));
    // V-4: a retry copies the source run's values (source copied), and only those.
    const copied = await copyRunValues(tx, { userId: w.user.id, fromRunId: a.id, toRunId: b.id });
    assert.ok(copied.includes(contact));
    assert.equal(await read(b.id, contact), "chinnu");
    // V-5: the profile's own write path refuses a password (only the login card keeps one).
    const r = await saveProfileValues(tx, { id: w.user.id }, { "session.password": { value: "x" } });
    assert.deepEqual(r.filled, []);
  });
  // V-5: no run wrote the profile: only the PAN the user saved is there, unchanged.
  const prof = await q<{ name: string; source: string }>(w, `select name, source from profile_values where user_id = '${w.user.id}' order by name`);
  assert.deepEqual(prof, [{ name: "profile.pan", source: "you" }]);
  const src = await q<{ source: string }>(w, `select distinct source from run_values where run_id = '${b.id}' and text_hash is not null order by source`);
  assert.ok(src.some((s) => s.source === "copied"), "copied values carry source copied");
});

scenario("values:run-again-copies-own-values", { world: { wa: { rotate: false, newOnTop: false } } }, async (w) => {
  // V-4: "run again" starts a new run with the SOURCE run's values (source copied), never another order's. The
  // learning run gave chinnu / hi; the skill's [run] R with "husn / hello" is stopped, then run again.
  await waOrder(w, WA, { save: "message a contact" });
  const saved = (await lastCard(w, "result"))!.data.save as { draftSkillId: string };
  const subagentId = (await subagentOf(w, saved.draftSkillId)).id;
  const r = (await runSkill(w, subagentId, "message husn saying hello on whatsapp"))!;
  await w.human.action({ type: "run_stop", runId: r.id });
  const res = await w.human.action({ type: "run_again", runId: r.id });
  assert.ok(!("error" in res && res.error), `run again started: ${JSON.stringify(res).slice(0, 200)}`);
  const again = (await lastRun(w))!;
  assert.notEqual(again.id, r.id, "run again made a new run");
  const hashes = async (runId: string) =>
    q<{ text_hash: string; source: string }>(w, `select text_hash, source from run_values where run_id = '${runId}' and text_hash is not null order by name`);
  const src = await hashes(r.id);
  const got = await hashes(again.id);
  assert.ok(src.length >= 2, "the source run holds its own values");
  assert.deepEqual(got.map((x) => x.text_hash).sort(), src.map((x) => x.text_hash).sort(), "run again holds exactly the source run's values");
  assert.ok(got.every((x) => x.source === "copied"), "copied values carry source copied");
});

/**
 * Runs the data step of migration 0021 (temp tables to their drop) on the bench database, as the migration does, then
 * what 0022 does to such a database next (CORE2-1b: on every real database 0022 runs after 0021): it marks 0021's
 * profile session `kind = 'profile'` and takes moved task answers back to history (no profile fact is touched).
 */
async function migrationDataStep(w: Parameters<typeof q>[0]): Promise<void> {
  const text = readFileSync(resolve(import.meta.dirname, "../../../../../packages/db/migrations/0021_run_values.sql"), "utf8");
  const steps = text.split("--> statement-breakpoint").map((x) => x.trim());
  const from = steps.findIndex((x) => x.includes('CREATE TEMP TABLE "core2_profile_cand"'));
  const to = steps.findIndex((x) => x.startsWith('DROP TABLE "core2_profile_cand"'));
  assert.ok(from >= 0 && to > from, "the migration's data step");
  for (const st of steps.slice(from, to + 1)) await q(w, st);
  const next = readFileSync(resolve(import.meta.dirname, "../../../../../packages/db/migrations/0022_order_values_fix.sql"), "utf8")
    .split("--> statement-breakpoint").map((x) => x.trim());
  const fix = next.filter((x) => x.includes('UPDATE "work_sessions" w SET "kind"') || x.startsWith('UPDATE "pii_vault"') || x.startsWith('DELETE FROM "profile_values"'));
  assert.equal(fix.length, 3, "0022's data steps");
  for (const st of fix) await q(w, st);
}

scenario("values:migration-0021-moves-profile-list", {}, async (w) => {
  // The data step of migration 0021 on old session values: only the profile list of the NEWEST session's salt moves
  // (a bind hash cannot be taken again in SQL), the vault row moves with it and still opens, no session value is
  // deleted. Later profile writes never change the history row, and "forget" removes the value with its history row.
  const uid = w.user.id;
  const [had] = await q<{ n: number }>(w, `select count(*)::int as n from work_sessions where user_id = '${uid}' and title = 'profile'`);
  assert.equal(had!.n, 0, "no profile session before the migration step (as on a database before 0021)");
  const older = await withUser(appDb(), uid, async (tx) => {
    const o = await createWorkSession(tx, { userId: uid, title: "old" });
    await putSessionValue(tx, { userId: uid, sessionId: o.id, name: "session.gstin", value: "27ABCPE1234F1Z5", source: "you" });
    return o;
  });
  await q(w, `update work_sessions set created_at = now() - interval '1 day' where id = '${older.id}'`);
  const newer = await withUser(appDb(), uid, async (tx) => {
    const n = await createWorkSession(tx, { userId: uid, title: "new" });
    await putSessionValue(tx, { userId: uid, sessionId: n.id, name: "session.pan", value: "ABCPE1234F", source: "you" });
    await putSessionValue(tx, { userId: uid, sessionId: n.id, name: "session.contact", value: "chinnu", source: "ai_ask" });
    await putSessionValue(tx, { userId: uid, sessionId: n.id, name: "session.company", value: "Fakecorp", source: "ai_ask", label: "Company (from your order)" });
    return n;
  });
  const before = await q<{ n: number }>(w, `select count(*)::int as n from session_values where user_id = '${uid}'`);
  await migrationDataStep(w);
  const prof = await q<{ name: string }>(w, `select name from profile_values where user_id = '${uid}' order by name`);
  assert.deepEqual(prof.map((r) => r.name), ["profile.pan"], "only the newest salt's profile list moves (no task word, no order value)");
  const after = await q<{ n: number }>(w, `select count(*)::int as n from session_values where user_id = '${uid}'`);
  assert.deepEqual(after, before, "no session value is deleted");
  await withUser(appDb(), uid, async (tx) => {
    assert.equal((await readProfileValueForTyping(tx, uid, "session.pan"))?.value, "ABCPE1234F", "the moved vault row still opens");
    const b = await profileBindHashes(tx, uid);
    assert.equal(b.binds.find((x) => x.bind === "session.pan")?.hash, bindHash(b.salt, "ABCPE1234F"), "the moved bind hash uses the profile salt");
  });
  // Hashes and tokens only (no decrypt outside the typing paths, J4).
  const tokens = async () => {
    const [h] = await q<{ t: string; h: string }>(w, `select vault_token as t, text_hash as h from session_values where session_id = '${newer.id}' and name = 'session.pan'`);
    const [p] = await q<{ t: string }>(w, `select vault_token as t from profile_values where user_id = '${uid}' and name = 'profile.pan'`);
    return { history: h!, profile: p?.t ?? null };
  };
  const moved = await tokens();
  assert.equal(moved.history.t, moved.profile, "the moved profile value shares the history row's vault row");
  // A new profile value never re-seals the shared vault row (the history row keeps its value), and the session's own
  // write never changes the profile value.
  await withUser(appDb(), uid, (tx) => putProfileValue(tx, { userId: uid, name: "session.pan", value: "ABCPF9999K", source: "you" }));
  const put = await tokens();
  assert.equal(put.history.t, moved.history.t, "the history row keeps its vault row");
  assert.notEqual(put.profile, moved.profile, "the profile value got its own vault row");
  await withUser(appDb(), uid, (tx) => putSessionValue(tx, { userId: uid, sessionId: newer.id, name: "session.pan", value: "ABCPT4321Q", source: "connector" }));
  await withUser(appDb(), uid, async (tx) => {
    assert.equal((await readProfileValueForTyping(tx, uid, "session.pan"))?.value, "ABCPF9999K", "a session write leaves the profile value");
    assert.ok(await forgetProfileValue(tx, uid, "profile.pan"), "forget works");
    assert.equal(await readProfileValueForTyping(tx, uid, "session.pan"), null);
  });
  const gst = await q<{ n: number }>(w, `select count(*)::int as n from session_values sv join pii_vault v on v.token = sv.vault_token and v.session_id = sv.session_id where sv.session_id = '${older.id}' and sv.name = 'session.gstin'`);
  assert.equal(gst[0]!.n, 1, "the older salt's value stays history, with its vault row");
});

scenario("values:migration-0021-forget-shared-row", {}, async (w) => {
  // "forget" right after the migration (the profile value still shares its vault row with the history row).
  const uid = w.user.id;
  const s = await withUser(appDb(), uid, async (tx) => {
    const s = await createWorkSession(tx, { userId: uid, title: "new" });
    await putSessionValue(tx, { userId: uid, sessionId: s.id, name: "session.pan", value: "ABCPE1234F", source: "you" });
    return s;
  });
  await migrationDataStep(w);
  await withUser(appDb(), uid, async (tx) => {
    assert.ok(await forgetProfileValue(tx, uid, "session.pan"), "forget works on a moved value");
    assert.equal(await readProfileValueForTyping(tx, uid, "session.pan"), null);
  });
  const left = await q<{ n: number }>(w, `select count(*)::int as n from session_values where session_id = '${s.id}' and name = 'session.pan'`);
  assert.equal(left[0]!.n, 0, "its history row went with it");
});
