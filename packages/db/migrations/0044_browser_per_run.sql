-- D-cloudrun1 (plan-cloud-credits "Cloud browser", G4 G5 G6 G9): one short-lived browser container per RUN.
-- runs."where": where the run's browser is ('local' = the user's own Chrome through the extension, 'server' = the
--   FINORCH live browser). Replaces the web process's in-memory registry (G4): every web process sees the same answer.
-- runs.browser_ms / stream_bytes: what the live browser used for this run (G9), summed over its tasks; the credits
--   module reads them (it owns the price). browser_end: why the last live browser of the run stopped (the credits
--   module refunds 'not_started'; the run page names the reason).
-- extension_pair_codes.run_id / extension_sessions.run_id (G6): a code made for one run pairs a device bound to that
--   run only; the run token route refuses it for any other run, and run end revokes it.
-- browser_tasks: one row per container task of a run. The 60 s single-use start ticket is stored as its sha256 only.
--   At most one task per run is not 'ended' (unique partial index).
-- browser_viewer_tokens (G5): the 60 s single-use viewer token, sha256 only, in the database (works with 2 web
--   processes; the in-memory used-token set is gone).
-- RLS: both new tables are owned (user_id) and secured by orchesh_secure_tables() (owner_only, 0001).
-- Rollback (by hand): DROP TABLE browser_viewer_tokens, browser_tasks; drop the run_id columns of
-- extension_sessions and extension_pair_codes; drop runs.browser_end, stream_bytes, browser_ms, "where" and their checks.
ALTER TABLE "runs" ADD COLUMN "where" text DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_where" CHECK ("where" IN ('local', 'server'));--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "browser_ms" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "stream_bytes" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "browser_end" text;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_browser_meter" CHECK ("browser_ms" >= 0 AND "stream_bytes" >= 0);--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_browser_end" CHECK ("browser_end" IS NULL OR "browser_end" IN ('ended', 'idle_no_viewer', 'wall_clock', 'not_started', 'dsc_handback', 'host_lost'));--> statement-breakpoint
ALTER TABLE "extension_pair_codes" ADD COLUMN "run_id" uuid REFERENCES "runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "extension_sessions" ADD COLUMN "run_id" uuid REFERENCES "runs"("id") ON DELETE CASCADE;--> statement-breakpoint
CREATE INDEX "extension_sessions_run_id_idx" ON "extension_sessions" ("run_id") WHERE "run_id" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "browser_tasks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "ticket_hash" text NOT NULL,
  "ticket_expires_at" timestamp with time zone NOT NULL,
  "ticket_used_at" timestamp with time zone,
  "launcher" text NOT NULL,
  "task_ref" text,
  "start" jsonb NOT NULL,
  "status" text DEFAULT 'starting' NOT NULL,
  "hello_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "end_reason" text,
  "browser_ms" bigint DEFAULT 0 NOT NULL,
  "stream_bytes" bigint DEFAULT 0 NOT NULL,
  CONSTRAINT "browser_tasks_ticket_hash_unique" UNIQUE ("ticket_hash"),
  CONSTRAINT "browser_tasks_launcher" CHECK ("launcher" IN ('local', 'ecs')),
  CONSTRAINT "browser_tasks_status" CHECK ("status" IN ('starting', 'live', 'stopping', 'ended')),
  CONSTRAINT "browser_tasks_task_ref" CHECK ("task_ref" IS NULL OR char_length("task_ref") BETWEEN 1 AND 300),
  CONSTRAINT "browser_tasks_meter" CHECK ("browser_ms" >= 0 AND "stream_bytes" >= 0)
);--> statement-breakpoint
CREATE UNIQUE INDEX "browser_tasks_one_open_per_run" ON "browser_tasks" ("run_id") WHERE "status" <> 'ended';--> statement-breakpoint
CREATE TABLE "browser_viewer_tokens" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  CONSTRAINT "browser_viewer_tokens_token_hash_unique" UNIQUE ("token_hash")
);--> statement-breakpoint
CREATE INDEX "browser_viewer_tokens_expires_at_idx" ON "browser_viewer_tokens" ("expires_at");--> statement-breakpoint
SELECT orchesh_secure_tables();
