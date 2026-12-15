/** D-provider1 (migration 0042): one key per provider, base URL / model columns, ai_usage.provider. No database here. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { getTableConfig } from "drizzle-orm/pg-core";
import { AI_PROVIDERS } from "@orchesh/shared";
import { aiUsage, apiKeys } from "./schema.ts";

const sql = readFileSync(resolve(import.meta.dirname, "../migrations/0042_ai_providers.sql"), "utf8");
const journal = JSON.parse(readFileSync(resolve(import.meta.dirname, "../migrations/meta/_journal.json"), "utf8")) as { entries: { idx: number; tag: string }[] };

test("0042: in the journal, right after 0041", () => {
  const i = journal.entries.findIndex((e) => e.tag === "0042_ai_providers");
  assert.ok(i > 0);
  assert.equal(journal.entries[i - 1]!.tag, "0041_api_owner_submit");
  assert.equal(journal.entries[i]!.idx, journal.entries[i - 1]!.idx + 1);
});

test("0042: existing keys stay Anthropic keys; the provider list matches @orchesh/shared", () => {
  assert.match(sql, /UPDATE "api_keys" SET "provider" = 'anthropic' WHERE "provider" IS NULL OR "provider" = ''/);
  assert.doesNotMatch(sql, /DELETE FROM "api_keys"/, "no key is deleted");
  const listed = /CHECK \("provider" IN \(([^)]*)\)\)/.exec(sql)?.[1]?.split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(listed, [...AI_PROVIDERS]);
});

test("0042: one main key per user and provider, the spare only for Anthropic, models and base URL rules", () => {
  assert.match(sql, /CREATE UNIQUE INDEX "api_keys_user_provider_main" ON "api_keys" \("user_id", "provider"\) WHERE "status" <> 'spare'/);
  assert.match(sql, /CREATE UNIQUE INDEX "api_keys_user_provider_spare" ON "api_keys" \("user_id", "provider"\) WHERE "status" = 'spare'/);
  assert.match(sql, /CHECK \("status" <> 'spare' OR "provider" = 'anthropic'\)/);
  assert.match(sql, /CHECK \(\("provider" = 'openai_compat'\) = \("base_url" IS NOT NULL\) AND \("base_url" IS NULL OR "base_url" ~ '\^https:\/\/'\)\)/);
  assert.match(sql, /CHECK \("provider" = 'anthropic' OR \("model_small" IS NOT NULL AND "model_large" IS NOT NULL\)\)/);
  assert.match(sql, /ALTER TABLE "ai_usage" ADD COLUMN "provider" text DEFAULT 'anthropic' NOT NULL/);
  assert.doesNotMatch(sql, /CREATE TABLE/, "no new table, so RLS (owner_only) is unchanged");
});

test("0042: the Drizzle schema has the same columns, checks and indexes", () => {
  const k = getTableConfig(apiKeys);
  for (const c of ["base_url", "model_small", "model_large", "provider"]) assert.ok(k.columns.some((x) => x.name === c), c);
  assert.deepEqual(k.checks.map((c) => c.name).sort(), ["api_keys_base_url", "api_keys_models", "api_keys_provider_known", "api_keys_spare_anthropic"]);
  assert.deepEqual(k.indexes.map((i) => i.config.name).sort(), ["api_keys_user_provider_main", "api_keys_user_provider_spare"]);
  const u = getTableConfig(aiUsage).columns.find((c) => c.name === "provider");
  assert.ok(u?.notNull && u.default === "anthropic");
});
