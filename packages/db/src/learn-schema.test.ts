/** L1/L2 (migration 0023): skill_vectors.subagent_id is a real FK (a deleted skill takes its vector with it). No database here. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { skillVectors, subagents } from "./schema.ts";

test("0023: skill_vectors.subagent_id references subagents with ON DELETE CASCADE (schema and migration)", () => {
  const fk = getTableConfig(skillVectors).foreignKeys.map((f) => f.reference()).find((r) => r.columns.some((c) => c.name === "subagent_id"));
  assert.ok(fk, "an FK on subagent_id");
  assert.equal(fk.foreignTable, subagents);
  assert.match(readFileSync(resolve(import.meta.dirname, "../migrations/0023_learn_memory.sql"), "utf8"), /"subagent_id" uuid NOT NULL REFERENCES "subagents"\("id"\) ON DELETE CASCADE/);
});
