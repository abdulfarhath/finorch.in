-- D-cloudrun10 (SHORTCUTS 406 closed): a lost live-browser link is redialled instead of pausing the run.
-- browser_redial_tokens: the short-lived single-use token the app hands a per-run browser host over its live link once the run
--   has started (rotated every 60 s, each good for 150 s). Only its sha256 is stored, like the start ticket. After a drop the
--   host dials again with it within the 60 s grace; ONE update spends it (and every other token of the task goes), and only
--   while the task is live. The task (and so the run) goes on; past the grace the run is paused as before (host_lost).
-- RLS: owned (user_id), secured by orchesh_secure_tables() (owner_only, 0001). The redial claim runs on the jobs pool (the
--   host is no user), as the start ticket's does. It goes with its task.
-- Rollback (by hand): DROP TABLE browser_redial_tokens.
CREATE TABLE "browser_redial_tokens" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "task_id" uuid NOT NULL REFERENCES "browser_tasks"("id") ON DELETE CASCADE,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  CONSTRAINT "browser_redial_tokens_token_hash_unique" UNIQUE ("token_hash")
);--> statement-breakpoint
CREATE INDEX "browser_redial_tokens_task_idx" ON "browser_redial_tokens" ("task_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
