/**
 * CORE2-1 (SPEC-5 §5.1, D-core2-10): migration 0021 adds run_values (a run's own values) and profile_values (the
 * user's long-lived values), both under RLS; session_values stays (no row deleted). No database here: the migration
 * text and the journal (the bench runs the migration for real on PGlite).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { BUILT_IN_VALUES, isBuiltInValue, isProfileValueName, profileNameOf, sessionNameOf } from "./run-values.ts";
import { CHAT_VALUE_SOURCES, chatValues, profileValues, runValues, RUN_VALUE_SOURCES, PROFILE_VALUE_SOURCES } from "./schema.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("0021: run_values per run (unique run_id + name, cascade with the run), profile_values per user; RLS last", () => {
  const sql = mig("0021_run_values.sql");
  assert.match(sql, /CREATE TABLE "run_values"[\s\S]*"run_id" uuid NOT NULL REFERENCES "runs"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /CONSTRAINT "run_values_run_id_name_unique" UNIQUE \("run_id", "name"\)/);
  assert.match(sql, /"vault_token" uuid REFERENCES "pii_vault"\("token"\)/);
  assert.match(sql, /CREATE TABLE "profile_values"[\s\S]*CONSTRAINT "profile_values_user_id_name_unique" UNIQUE \("user_id", "name"\)/);
  // V-6: the built-ins are reserved in both tables.
  assert.match(sql, /"name" NOT IN \('session\.run_id', 'session\.today'\)/);
  assert.match(sql, /"name" NOT IN \('profile\.run_id', 'profile\.today'\)/);
  // The sources of SPEC-5 §5.1, in the CHECKs and in the schema type lists.
  assert.match(sql, /"source" IN \('order', 'you', 'ai_ask', 'connector', 'upload', 'default', 'copied'\)/);
  assert.match(sql, /"source" IN \('you', 'upload', 'connector'\)/);
  assert.deepEqual([...RUN_VALUE_SOURCES], ["order", "you", "ai_ask", "connector", "upload", "default", "copied"]);
  assert.deepEqual([...PROFILE_VALUE_SOURCES], ["you", "upload", "connector"]);
  // session_values is kept: the migration copies the profile list, it never deletes or drops a session value.
  assert.doesNotMatch(sql, /DELETE FROM "session_values"|DROP TABLE "session_values"|TRUNCATE/i);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/, "RLS (owner_only on user_id) is applied last");
  assert.equal(getTableConfig(runValues).name, "run_values");
  assert.equal(getTableConfig(profileValues).name, "profile_values");
});

test("0021 in the journal after every earlier migration (number final once 0019 / 0020 land)", () => {
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = journal.entries.find((x) => x.tag === "0021_run_values");
  assert.ok(e, "0021_run_values is in the journal");
  assert.ok(e.when > 1796400000000, "applied after the other chat's 0019 / 0020");
  for (const x of journal.entries) if (x !== e && x.idx < e.idx) assert.ok(x.when < e.when, `${x.tag} runs before 0021`);
});

test("V-6 built-ins and the name maps: session.x <-> profile.x", () => {
  assert.deepEqual([...BUILT_IN_VALUES], ["session.run_id", "session.today"]);
  assert.ok(isBuiltInValue("session.today") && isBuiltInValue("session.run_id") && !isBuiltInValue("session.pan"));
  assert.equal(profileNameOf("session.pan"), "profile.pan");
  assert.equal(profileNameOf("profile.pan"), "profile.pan");
  assert.equal(sessionNameOf("profile.gstin"), "session.gstin");
  assert.ok(isProfileValueName("profile.pan") && !isProfileValueName("session.pan") && !isProfileValueName("profile.PAN"));
});

test("0022 (CORE2-1b): kind marks the one profile session, chat_values wait for a chat's next run, data fix keeps history", () => {
  const sql = mig("0022_order_values_fix.sql");
  assert.match(sql, /ADD COLUMN "kind" text DEFAULT 'work' NOT NULL/);
  assert.match(sql, /CREATE UNIQUE INDEX "work_sessions_one_profile" ON "work_sessions" \("user_id"\) WHERE kind = 'profile'/);
  assert.match(sql, /CREATE TABLE "chat_values"[\s\S]*"chat_id" uuid NOT NULL REFERENCES "chats"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /CONSTRAINT "chat_values_chat_id_name_unique" UNIQUE \("chat_id", "name"\)/);
  assert.match(sql, /"vault_token" uuid NOT NULL REFERENCES "pii_vault"\("token"\)/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION orchesh_is_profile_fact\(n text\)/);
  // The data fix deletes a profile row only where its history row still holds the value; never a session value.
  assert.match(sql, /DELETE FROM "profile_values" pv USING "session_values" sv\s+WHERE sv\."vault_token" = pv\."vault_token" AND NOT orchesh_is_profile_fact/);
  assert.doesNotMatch(sql, /DELETE FROM "session_values"|DROP TABLE "session_values"|TRUNCATE/i);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/, "RLS (owner_only on user_id) is applied last");
  assert.equal(getTableConfig(chatValues).name, "chat_values");
  assert.deepEqual([...CHAT_VALUE_SOURCES], ["you", "ai_ask", "upload"]);
});

test("0022 in the journal: before 0023, with increasing `when` (a lower `when` is skipped by drizzle without an error)", () => {
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const i = journal.entries.findIndex((x) => x.tag === "0022_order_values_fix");
  assert.ok(i >= 0, "0022 is in the journal");
  const e = journal.entries[i]!;
  // idx = position (journal tests); later lanes may add entries after it, so 0022 is not required to be the last one.
  assert.equal(e.idx, i);
  assert.equal(e.when, 1796800000000);
  const j = journal.entries.findIndex((x) => x.tag === "0023_learn_memory");
  if (j >= 0) assert.ok(i < j, "0022 comes before 0023");
  for (let k = 1; k < journal.entries.length; k++) assert.ok(journal.entries[k]!.when > journal.entries[k - 1]!.when, `${journal.entries[k]!.tag} has a larger when than the one before`);
  // Every earlier entry runs before it; every later one (0024 skill_find, FIND) has a greater `when` and the next idx.
  for (const x of journal.entries) if (x !== e) assert.ok(x.idx < e.idx ? x.when < e.when : x.when > e.when, `${x.tag} is ordered around 0022`);
});
