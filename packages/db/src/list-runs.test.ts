/**
 * #6 loop over a list (migration 0031): list_runs + list_rows, both under RLS on user_id; no cell value column; in the
 * journal after 0023 with a higher `when`. No database here (the bench runs the migration on PGlite).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { LIST_ROW_STATUSES, LIST_STATUSES, listRows, listRuns } from "./schema.ts";

const sql = readFileSync(resolve(import.meta.dirname, "../migrations/0031_list_runs.sql"), "utf8");

test("0031: both tables are owned (user_id) and secured; the statuses match the schema lists", () => {
  assert.match(sql, /CREATE TABLE "list_runs"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /CREATE TABLE "list_rows"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.ok(sql.trimEnd().endsWith("SELECT orchesh_secure_tables();"), "RLS last");
  assert.match(sql, new RegExp(`"status" IN \\(${LIST_STATUSES.map((s) => `'${s}'`).join(", ")}\\)`));
  assert.match(sql, new RegExp(`"status" IN \\(${LIST_ROW_STATUSES.map((s) => `'${s}'`).join(", ")}\\)`));
  assert.match(sql, /"row_count" BETWEEN 1 AND 1000/);
  assert.match(sql, /CONSTRAINT "list_rows_list_idx_unique" UNIQUE \("list_id", "idx"\)/);
});

test("0031: no column holds a cell value (rows keep index, status, run and a code note only)", () => {
  const cols = getTableConfig(listRows).columns.map((c) => c.name).sort();
  assert.deepEqual(cols, ["created_at", "id", "idx", "list_id", "note", "org_id", "run_id", "status", "updated_at", "user_id"]);
  const listCols = getTableConfig(listRuns).columns.map((c) => c.name);
  for (const bad of ["cells", "values", "rows", "data"]) assert.ok(!listCols.includes(bad), bad);
});

test("0031 in the journal: last, with a higher `when` than 0023", () => {
  const journal = JSON.parse(readFileSync(resolve(import.meta.dirname, "../migrations/meta/_journal.json"), "utf8")) as { entries: { tag: string; when: number }[] };
  const i = journal.entries.findIndex((x) => x.tag === "0031_list_runs");
  const j = journal.entries.findIndex((x) => x.tag === "0023_learn_memory");
  assert.ok(i > j && j >= 0);
  assert.ok(journal.entries[i]!.when > journal.entries[j]!.when);
});

test("0047 (D-startcard5): list_runs.where is the first row run's place (local or server, NULL before); RLS run again; journal in order", () => {
  const m = readFileSync(resolve(import.meta.dirname, "../migrations/0047_list_where.sql"), "utf8");
  assert.match(m, /ALTER TABLE "list_runs" ADD COLUMN "where" text;/);
  assert.match(m, /CHECK \("where" IS NULL OR "where" IN \('local', 'server'\)\)/);
  assert.ok(m.trimEnd().endsWith("SELECT orchesh_secure_tables();"), "RLS last");
  assert.equal(getTableConfig(listRuns).columns.find((c) => c.name === "where")?.notNull, false, "the schema has it, nullable");
  const journal = JSON.parse(readFileSync(resolve(import.meta.dirname, "../migrations/meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };
  const e = journal.entries.find((x) => x.tag === "0047_list_where");
  assert.ok(e);
  assert.equal(e.idx, journal.entries.find((x) => x.tag === "0046_start_holds")!.idx + 1);
  assert.deepEqual(journal.entries.map((x) => x.idx), journal.entries.map((_, i) => i), "journal idx has no gap");
});
