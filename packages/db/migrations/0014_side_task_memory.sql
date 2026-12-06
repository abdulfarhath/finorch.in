-- M12 J7 + J9 (FIX_DECISIONS_TAKEN D-cc4, D-cc6). No new table, so RLS is unchanged: chat_task_state keeps its
-- owner_only policy (0011, orchesh_secure_tables) and the new columns are covered by it.
-- J7 side task: a chat can park ONE run (paused, reason "side task") while a side task runs in the same chat and work
-- session. parked_run_id names it; it is set to null when the run is deleted (like run_id, 0013).
ALTER TABLE "chat_task_state" ADD COLUMN IF NOT EXISTS "parked_run_id" uuid;--> statement-breakpoint
ALTER TABLE "chat_task_state" DROP CONSTRAINT IF EXISTS "chat_task_state_parked_run_id_runs_id_fk";--> statement-breakpoint
ALTER TABLE "chat_task_state" ADD CONSTRAINT "chat_task_state_parked_run_id_runs_id_fk" FOREIGN KEY ("parked_run_id") REFERENCES "runs"("id") ON DELETE SET NULL;--> statement-breakpoint
-- J9 rolling summary of the chat's older turns for the brain (value-blind text, scrubbed before it is stored) and
-- how many of the oldest messages it covers.
ALTER TABLE "chat_task_state" ADD COLUMN IF NOT EXISTS "brain_summary" text;--> statement-breakpoint
ALTER TABLE "chat_task_state" ADD COLUMN IF NOT EXISTS "brain_summary_turns" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- J7: one NOT-paused active run per work session. A paused run no longer blocks the index, so a parked run and its
-- side task can share the session; createRun (runs.ts) still refuses a new run while a paused run is NOT parked, and a
-- parked run cannot resume (paused -> running) while another active run of the session is open (this index).
DROP INDEX IF EXISTS "runs_one_active_per_session";--> statement-breakpoint
CREATE UNIQUE INDEX "runs_one_active_per_session" ON "runs" ("session_id") WHERE "status" NOT IN ('done', 'failed', 'stopped', 'paused');
