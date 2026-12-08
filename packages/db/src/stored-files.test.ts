/**
 * Feature #8 (migration 0030): stored_files per user (RLS, applied last) and per client, linked to run and step,
 * soft delete + retention default. No database here: the migration text and the journal (the bench runs it on PGlite).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { storedFiles } from "./schema.ts";
import { STORED_FILE_RETENTION_DAYS, STORED_FILE_SLOT_RE } from "./stored-files.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("0030: stored_files has owner, run + step link, client, slot, name/size/type/sha256, soft delete, retention; RLS last", () => {
  const sql = mig("0030_stored_files.sql");
  assert.match(sql, /CREATE TABLE "stored_files"/);
  for (const col of ["user_id", "run_id", "step_id", "client_ref", "slot", "name", "size", "mime", "type", "sha256", "s3_key", "deleted_at", "expires_at"])
    assert.match(sql, new RegExp(`"${col}" `), col);
  assert.match(sql, /"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"expires_at" timestamp with time zone DEFAULT \(now\(\) \+ interval '365 days'\) NOT NULL/);
  assert.equal(STORED_FILE_RETENTION_DAYS, 365, "code and migration agree on the retention default");
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/, "RLS (owner_only on user_id) is applied last");
  assert.equal(getTableConfig(storedFiles).name, "stored_files");
  // review L-5: every evidence read runs a not-exists on evidence_id, so it has an index (migration and drizzle schema)
  assert.match(sql, /CREATE INDEX "stored_files_evidence_idx" ON "stored_files" \("evidence_id"\)/);
  assert.ok(getTableConfig(storedFiles).indexes.some((i) => i.config.name === "stored_files_evidence_idx"), "the drizzle schema has it too");
  assert.ok(STORED_FILE_SLOT_RE.test("file.gstr2b") && !STORED_FILE_SLOT_RE.test("session.pan") && !STORED_FILE_SLOT_RE.test("file.../x"));
});

test("0030 is in the journal after 0023 with a larger `when`", () => {
  const j = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const i = j.entries.findIndex((x) => x.tag === "0030_stored_files");
  const k = j.entries.findIndex((x) => x.tag === "0023_learn_memory");
  assert.ok(i > k && k >= 0);
  assert.ok(j.entries[i]!.when > j.entries[k]!.when);
  assert.equal(j.entries[i]!.idx, j.entries[i - 1]!.idx + 1);
});
