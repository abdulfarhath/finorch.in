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
import { profileValues, runValues, RUN_VALUE_SOURCES, PROFILE_VALUE_SOURCES } from "./schema.ts";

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
