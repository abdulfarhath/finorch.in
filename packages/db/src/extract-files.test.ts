/**
 * Feature #7 (D-ext1): migration 0032 adds extract_files (the CSV / XLSX a run's extract step wrote). The migration
 * text and the journal; the bench runs the migration for real on PGlite (apps/web/src/lib/extract/file-store.test.ts).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { extractFiles } from "./schema.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("0032: extract_files per run (cascade), per user, encrypted bytes, retention default; RLS last", () => {
  const sql = mig("0032_extract_files.sql");
  assert.match(sql, /"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"run_id" uuid NOT NULL REFERENCES "runs"\("id"\) ON DELETE CASCADE/);
  assert.match(sql, /"bytes" bytea NOT NULL/);
  assert.match(sql, /"data_key_id" text NOT NULL/);
  assert.match(sql, /"delete_after" timestamp with time zone DEFAULT now\(\) \+ interval '90 days' NOT NULL/);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/, "RLS (owner_only on user_id) is applied last");
  const cfg = getTableConfig(extractFiles);
  assert.equal(cfg.name, "extract_files");
  assert.deepEqual(cfg.columns.map((c) => c.name).sort(), [
    "bytes", "created_at", "data_key_id", "delete_after", "id", "mime", "name", "org_id", "problems", "rows", "run_id", "size", "updated_at", "user_id",
  ]);
});

test("0032 in the journal at its position, after every earlier migration", () => {
  const journal = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const i = journal.entries.findIndex((x) => x.tag === "0032_extract_files");
  assert.ok(i > 0, "0032_extract_files is in the journal");
  assert.equal(journal.entries[i]!.idx, i, "idx is the position (numbers 0024..0031 belong to other lanes)");
  assert.ok(journal.entries[i]!.when > journal.entries[i - 1]!.when, "a larger when than the one before");
});
