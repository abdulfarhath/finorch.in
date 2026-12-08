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

test("0024 in the journal: after 0022, a greater `when`, idx = position", () => {
  const j = JSON.parse(mig("meta/_journal.json")) as { entries: { idx: number; tag: string; when: number }[] };
  const e = j.entries.find((x) => x.tag === "0024_skill_find");
  assert.ok(e);
  assert.equal(e.idx, j.entries.indexOf(e));
  for (const x of j.entries) if (x !== e && x.idx < e.idx) assert.ok(x.when < e.when);
});
