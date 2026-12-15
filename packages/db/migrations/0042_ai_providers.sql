-- D-provider1 (owner request, 15 Dec 2026): BYOK keys for more AI providers. api_keys already has "provider"
-- (default 'anthropic'), so every existing key stays an Anthropic key. New: one main key per user and provider (status
-- active / invalid), the Anthropic spare (F-14) stays the only spare; base_url for an OpenAI-compatible server; a model
-- id per tier (small / large) for every provider but Anthropic. ai_usage records the provider of each call (R11).
-- The active provider is users.settings.aiProvider (jsonb, absent = 'anthropic'): no column. No new table, so RLS
-- (owner_only, 0001) is unchanged.
-- Rollback (by hand): drop the two indexes, the four checks, the four columns.
UPDATE "api_keys" SET "provider" = 'anthropic' WHERE "provider" IS NULL OR "provider" = '';--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "base_url" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "model_small" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD COLUMN "model_large" text;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_provider_known" CHECK ("provider" IN ('anthropic', 'openai', 'gemini', 'openrouter', 'openai_compat'));--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_spare_anthropic" CHECK ("status" <> 'spare' OR "provider" = 'anthropic');--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_base_url" CHECK (("provider" = 'openai_compat') = ("base_url" IS NOT NULL) AND ("base_url" IS NULL OR "base_url" ~ '^https://'));--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_models" CHECK ("provider" = 'anthropic' OR ("model_small" IS NOT NULL AND "model_large" IS NOT NULL));--> statement-breakpoint
-- Before the unique index: the app kept one main key per user, so duplicates are not expected. If an Anthropic user
-- has two non-spare keys and no spare, the older one becomes the spare (nothing is deleted). Any other duplicate makes
-- the index fail, and the migration stops for a person to look (no key is guessed away).
WITH ranked AS (
  SELECT "id", "user_id", "provider",
    row_number() OVER (PARTITION BY "user_id", "provider" ORDER BY "created_at" DESC, "id" DESC) AS rn
  FROM "api_keys" WHERE "status" <> 'spare'
)
UPDATE "api_keys" k SET "status" = 'spare'
FROM ranked r
WHERE k."id" = r."id" AND r.rn = 2 AND r."provider" = 'anthropic'
  AND NOT EXISTS (SELECT 1 FROM "api_keys" s WHERE s."user_id" = r."user_id" AND s."provider" = 'anthropic' AND s."status" = 'spare');--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_user_provider_main" ON "api_keys" ("user_id", "provider") WHERE "status" <> 'spare';--> statement-breakpoint
CREATE UNIQUE INDEX "api_keys_user_provider_spare" ON "api_keys" ("user_id", "provider") WHERE "status" = 'spare';--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "provider" text DEFAULT 'anthropic' NOT NULL;
