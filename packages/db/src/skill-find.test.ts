/** FIND (0024): order_phrasings under RLS, description columns, merged_into; the journal places it after 0022. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { orderPhrasings } from "./schema.ts";

const mig = (f: string) => readFileSync(resolve(import.meta.dirname, "../migrations", f), "utf8");

test("0024: order_phrasings is one row per user and template, checked, with RLS applied last", () => {
  const sql = mig("0024_skill_find.sql");
  assert.match(sql, /CREATE TABLE "order_phrasings"[\s\S]*"user_id" uuid NOT NULL REFERENCES "users"\("id"\)/);
  assert.match(sql, /"subagent_id" uuid NOT NULL REFERENCES "subagents"\("id"\)/);
  assert.match(sql, /UNIQUE \("user_id", "template"\)/);
  assert.match(sql, /"fit" IN \('same', 'extends'\)/);
  assert.match(sql, /ADD COLUMN "description" text/);
  assert.match(sql, /ADD COLUMN "merged_into" uuid REFERENCES "subagents"\("id"\)/);
  assert.doesNotMatch(sql.replace(/^--.*$/gm, ""), /DROP TABLE|DELETE FROM|TRUNCATE/i);
  assert.match(sql.trim(), /SELECT orchesh_secure_tables\(\);$/);
  assert.equal(getTableConfig(orderPhrasings).name, "order_phrasings");
});

test("0024 in the journal: after 0022 (and after learn's 0023 when it is there), `when` strictly rising, idx = position", () => {
  // drizzle's migrator reads the entries in array order and applies every one whose `when` is greater than the last applied
  // `created_at` (it never reads `idx`); the repo's journal tests also want idx = position with no gap. So: array order and
  // a strictly rising `when` are what matter; at the merge with lane/learn the 0023 entry goes in before this one and this
  // entry's idx becomes 24 (docs/review/find.md).
  const j = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = j.entries.find((x) => x.tag === "0024_skill_find");
  assert.ok(e);
  j.entries.forEach((x, i) => assert.equal(x.idx, i, `idx = position at ${x.tag}`));
  j.entries.slice(1).forEach((x, i) => assert.ok(x.when > j.entries[i]!.when, `when rises at ${x.tag}`));
  const at = (t: string) => j.entries.findIndex((x) => x.tag === t);
  assert.ok(at("0024_skill_find") > at("0022_order_values_fix"));
  if (at("0023_learn_memory") >= 0) assert.equal(at("0024_skill_find"), at("0023_learn_memory") + 1, "learn's 0023 runs right before 0024");
  // Integ (9 Dec 2026): later lanes' migrations (0030+) follow 0024 in merge order; every one of them keeps a larger `when` (checked above).
  assert.ok(j.entries.slice(at("0024_skill_find") + 1).every((x) => x.tag > "0024"), "only later-numbered migrations follow 0024");
  assert.ok(e.when > 1796900000000, "after lane/learn's 0023 (when 1796900000000), so a database that has applied 0023 still applies 0024");
});
