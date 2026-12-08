-- #14 (D-wf1): the owner's one question for a NEW e-mail recipient / webhook URL of a workflow run. The card carries
-- only this row's id; the row holds salted hashes, never the address (R2). Yes stores `allow` per (workflow, target) in
-- workflow_targets, No stores `deny`; a replayed answer finds no pending row and does nothing. One ask per run + block.
-- RLS on user_id (orchesh_secure_tables).
-- Rollback (by hand): DROP TABLE workflow_asks;
CREATE TABLE "workflow_asks" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "workflow_id" uuid NOT NULL REFERENCES "workflows"("id") ON DELETE CASCADE,
  "workflow_run_id" uuid NOT NULL REFERENCES "workflow_runs"("id") ON DELETE CASCADE,
  "block_id" text NOT NULL,
  "kind" text NOT NULL,
  "target_hashes" text[] NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "answered_at" timestamp with time zone,
  CONSTRAINT "workflow_asks_unique" UNIQUE ("workflow_run_id", "block_id"),
  CONSTRAINT "workflow_asks_kind" CHECK ("kind" IN ('email', 'http')),
  CONSTRAINT "workflow_asks_status" CHECK ("status" IN ('pending', 'yes', 'no'))
);--> statement-breakpoint
SELECT orchesh_secure_tables();
