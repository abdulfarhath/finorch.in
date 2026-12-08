-- #5 + #14 WORKFLOWS (decided by cloud agent, 8 Dec 2026, D-wf1): chain saved skills into one workflow.
-- workflows: the owner's workflow (name, optional cron schedule read in Asia/Kolkata, the next time it is due).
-- workflow_versions: each saved definition (blocks; NAMES only, never a value, R2), hashed and signed like skills (R8).
-- workflow_runs: one run of a version: per-block status (`blocks`), the cursor, the work session that holds its values.
-- workflow_targets: per workflow, the e-mail recipients / webhook URLs the owner allowed once (#14); a salted hash, never
--   the address itself.
-- http_allowlist: per user, the hosts an HTTP block may call (#14, SSRF guard is in code).
-- All: RLS on user_id (orchesh_secure_tables). Numbered 0035: 0024..0034 are held by other lanes.
-- Rollback (by hand): DROP TABLE workflow_targets, workflow_runs, workflow_versions, workflows, http_allowlist;
CREATE TABLE "workflows" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "name" text NOT NULL,
  "schedule" text,
  "next_due_at" timestamp with time zone,
  "archived" boolean DEFAULT false NOT NULL,
  CONSTRAINT "workflows_len" CHECK (length("name") BETWEEN 1 AND 80 AND ("schedule" IS NULL OR length("schedule") <= 100))
);--> statement-breakpoint
CREATE INDEX "workflows_user_idx" ON "workflows" ("user_id");--> statement-breakpoint
CREATE INDEX "workflows_due_idx" ON "workflows" ("next_due_at") WHERE "next_due_at" IS NOT NULL AND NOT "archived";--> statement-breakpoint
CREATE TABLE "workflow_versions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "workflow_id" uuid NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "definition" jsonb NOT NULL,
  "content_hash" text NOT NULL,
  "kms_signature" text,
  "status" text DEFAULT 'draft' NOT NULL,
  "approved_by" uuid REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  CONSTRAINT "workflow_versions_unique" UNIQUE ("workflow_id", "version"),
  CONSTRAINT "workflow_versions_status" CHECK ("status" IN ('draft', 'approved', 'retired'))
);--> statement-breakpoint
CREATE INDEX "workflow_versions_user_idx" ON "workflow_versions" ("user_id");--> statement-breakpoint
CREATE TABLE "workflow_runs" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "workflow_id" uuid NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "version_id" uuid NOT NULL REFERENCES "workflow_versions"("id"),
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id"),
  "chat_id" uuid,
  "trigger" text NOT NULL,
  "status" text DEFAULT 'running' NOT NULL,
  "cursor" integer DEFAULT 0 NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "wake_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  CONSTRAINT "workflow_runs_trigger" CHECK ("trigger" IN ('manual', 'schedule', 'chat')),
  CONSTRAINT "workflow_runs_status" CHECK ("status" IN ('running', 'waiting_owner', 'done', 'failed', 'stopped'))
);--> statement-breakpoint
CREATE INDEX "workflow_runs_user_idx" ON "workflow_runs" ("user_id", "workflow_id");--> statement-breakpoint
CREATE INDEX "workflow_runs_wake_idx" ON "workflow_runs" ("wake_at") WHERE "wake_at" IS NOT NULL;--> statement-breakpoint
CREATE TABLE "workflow_targets" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "workflow_id" uuid NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "kind" text NOT NULL,
  "target_hash" text NOT NULL,
  "verdict" text NOT NULL,
  CONSTRAINT "workflow_targets_unique" UNIQUE ("workflow_id", "kind", "target_hash"),
  CONSTRAINT "workflow_targets_kind" CHECK ("kind" IN ('email', 'http')),
  CONSTRAINT "workflow_targets_verdict" CHECK ("verdict" IN ('allow', 'deny'))
);--> statement-breakpoint
CREATE TABLE "http_allowlist" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "host" text NOT NULL,
  CONSTRAINT "http_allowlist_unique" UNIQUE ("user_id", "host"),
  CONSTRAINT "http_allowlist_len" CHECK (length("host") BETWEEN 1 AND 253)
);--> statement-breakpoint
SELECT orchesh_secure_tables();
