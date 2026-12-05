-- M5 memory (D-mem1). D3: rules the user taught (`memories`), scope me | site | subagent; text <= 300 chars, refused
-- by the app when it looks like PII, a secret or a session value (R2). D5: `runs.outcome`, one line of what a run did
-- from step intents (never a value). RLS (owner_only on user_id) via orchesh_secure_tables().
CREATE TYPE "memory_scope" AS ENUM ('me', 'site', 'subagent');--> statement-breakpoint
CREATE TYPE "memory_status" AS ENUM ('proposed', 'approved');--> statement-breakpoint
CREATE TYPE "memory_source" AS ENUM ('command', 'correction');--> statement-breakpoint
CREATE TABLE "memories" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "scope" "memory_scope" NOT NULL,
  "scope_key" text,
  "text" text NOT NULL,
  "status" "memory_status" NOT NULL,
  "source" "memory_source" NOT NULL,
  CONSTRAINT "memories_text_len" CHECK (char_length("text") <= 300),
  CONSTRAINT "memories_scope_key" CHECK (("scope" = 'me') = ("scope_key" IS NULL))
);--> statement-breakpoint
CREATE INDEX "memories_user_scope" ON "memories" ("user_id", "scope", "scope_key", "created_at");--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "outcome" text;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_outcome_len" CHECK (char_length("outcome") <= 200);--> statement-breakpoint
SELECT orchesh_secure_tables();
