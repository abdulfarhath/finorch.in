-- FX1.2 (DATA_MODEL §2): work sessions, their values and files. SQL name `work_sessions` because better-auth
-- already owns `sessions` (AUDIT X1). Every run belongs to a work session. RLS via orchesh_secure_tables().
-- Test data only (CARRY_OVER §1): rows that would need a session are dropped, not backfilled.
UPDATE "ai_usage" SET "run_id" = NULL;--> statement-breakpoint
DELETE FROM "evidence";--> statement-breakpoint
DELETE FROM "gate_events";--> statement-breakpoint
DELETE FROM "run_steps";--> statement-breakpoint
DELETE FROM "runs";--> statement-breakpoint
DELETE FROM "pii_vault";--> statement-breakpoint
CREATE TYPE "session_value_source" AS ENUM ('upload', 'you', 'ai_ask');--> statement-breakpoint
CREATE TABLE "work_sessions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "title" text NOT NULL,
  "chat_id" uuid REFERENCES "chats"("id"),
  "bind_salt" text DEFAULT replace(gen_random_uuid()::text, '-', '') NOT NULL,
  "delete_after" timestamp with time zone DEFAULT (now() + interval '90 days') NOT NULL
);--> statement-breakpoint
CREATE INDEX "work_sessions_chat_idx" ON "work_sessions" ("chat_id");--> statement-breakpoint
ALTER TABLE "pii_vault" ADD COLUMN "session_id" uuid NOT NULL REFERENCES "work_sessions"("id");--> statement-breakpoint
CREATE TABLE "session_values" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id"),
  "name" text NOT NULL,
  "label" text NOT NULL,
  "vault_token" uuid NOT NULL REFERENCES "pii_vault"("token"),
  "source" "session_value_source" NOT NULL,
  "valid" boolean NOT NULL DEFAULT false,
  "text_hash" text NOT NULL,
  "bind_hash" text NOT NULL,
  CONSTRAINT "session_values_session_id_name_unique" UNIQUE ("session_id", "name"),
  CONSTRAINT "session_values_name_check" CHECK ("name" ~ '^session\.[a-z][a-z0-9_]{0,59}$')
);--> statement-breakpoint
CREATE TABLE "session_files" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id"),
  "name" text NOT NULL,
  "file_name" text NOT NULL,
  "s3_key" text NOT NULL,
  "sha256" text NOT NULL,
  "size" bigint NOT NULL,
  "mime" text NOT NULL,
  CONSTRAINT "session_files_session_id_name_unique" UNIQUE ("session_id", "name"),
  CONSTRAINT "session_files_name_check" CHECK ("name" ~ '^file\.[a-z][a-z0-9_]{0,59}$')
);--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "session_id" uuid NOT NULL REFERENCES "work_sessions"("id");--> statement-breakpoint
CREATE UNIQUE INDEX "runs_one_active_per_session" ON "runs" ("session_id") WHERE "status" NOT IN ('done', 'failed', 'stopped');--> statement-breakpoint
ALTER TABLE "run_steps" ADD COLUMN "saved_step_id" text;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD COLUMN "session_id" uuid REFERENCES "work_sessions"("id");--> statement-breakpoint
ALTER TABLE "teach_sessions" ADD COLUMN "session_id" uuid REFERENCES "work_sessions"("id");--> statement-breakpoint
SELECT orchesh_secure_tables();
