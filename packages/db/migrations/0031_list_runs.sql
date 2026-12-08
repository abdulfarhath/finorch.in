-- #6 LOOP OVER A LIST (lane listloop, 8 Dec 2026): "for each client in clients.xlsx, download GSTR-2B".
-- list_runs: one list order: the saved skill (subagent), the owner's sheet (a session file, pinned by its sha256), the
--   column -> value-name map (column indexes and `session.x` names only, checked by code), the row count and the state.
--   `headers` are the R2-safe header words the model saw (a header that looked like a value is "Column N").
-- list_rows: one row of the sheet: its index, its status and the replay run that did it. NO cell value is stored here:
--   a row's values are read from the file when its run starts and go straight to run_values (encrypted, R2).
-- Both: RLS on user_id (orchesh_secure_tables). Number 0031 (owner, 8 Dec): other lanes hold 0024..0030.
-- Rollback (by hand): DROP TABLE list_rows; DROP TABLE list_runs;
CREATE TABLE "list_runs" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid REFERENCES "chats"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id"),
  "subagent_id" uuid NOT NULL REFERENCES "subagents"("id") ON DELETE CASCADE,
  "file_id" uuid NOT NULL REFERENCES "session_files"("id") ON DELETE CASCADE,
  "file_name" text NOT NULL,
  "file_sha256" text NOT NULL,
  "headers" jsonb NOT NULL,
  "col_map" jsonb NOT NULL,
  "row_count" integer NOT NULL,
  "status" text DEFAULT 'ready' NOT NULL,
  "stop_on_fail" boolean DEFAULT false NOT NULL,
  "order_text" text,
  CONSTRAINT "list_runs_status_check" CHECK ("status" IN ('ready', 'running', 'paused', 'stopped', 'done')),
  CONSTRAINT "list_runs_rows_check" CHECK ("row_count" BETWEEN 1 AND 1000),
  CONSTRAINT "list_runs_len" CHECK (length("file_name") <= 200 AND length("file_sha256") = 64 AND ("order_text" IS NULL OR length("order_text") <= 500))
);--> statement-breakpoint
CREATE INDEX "list_runs_user_idx" ON "list_runs" ("user_id", "chat_id");--> statement-breakpoint
CREATE TABLE "list_rows" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "list_id" uuid NOT NULL REFERENCES "list_runs"("id") ON DELETE CASCADE,
  "idx" integer NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "run_id" uuid REFERENCES "runs"("id") ON DELETE SET NULL,
  "note" text,
  CONSTRAINT "list_rows_list_idx_unique" UNIQUE ("list_id", "idx"),
  CONSTRAINT "list_rows_status_check" CHECK ("status" IN ('queued', 'running', 'done', 'failed', 'needs_you')),
  CONSTRAINT "list_rows_note_len" CHECK ("note" IS NULL OR length("note") <= 200)
);--> statement-breakpoint
CREATE INDEX "list_rows_user_idx" ON "list_rows" ("user_id");--> statement-breakpoint
CREATE INDEX "list_rows_run_idx" ON "list_rows" ("run_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
