-- loop 8.5 (SPEC-2 §3.4 e): thumbs up/down on the `result` card. Codes only, no free text; never sent to the AI.
-- One vote per user and run. RLS (owner_only on user_id) via orchesh_secure_tables().
CREATE TYPE "feedback_vote" AS ENUM ('up', 'down');--> statement-breakpoint
CREATE TYPE "feedback_reason" AS ENUM ('wrong_value', 'wrong_step', 'stopped_early', 'too_slow', 'other');--> statement-breakpoint
CREATE TABLE "run_feedback" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id"),
  "vote" "feedback_vote" NOT NULL,
  "reason" "feedback_reason",
  CONSTRAINT "run_feedback_user_id_run_id_unique" UNIQUE ("user_id", "run_id"),
  CONSTRAINT "run_feedback_reason_check" CHECK ("reason" IS NULL OR "vote" = 'down')
);--> statement-breakpoint
SELECT orchesh_secure_tables();
