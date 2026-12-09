-- #5 WORKFLOWS (D-wf1, review fix M1): a workflow run's work session could not be deleted (retention job, user delete):
-- workflow_runs.session_id had no ON DELETE action. Now the run goes with its session (workflow_asks already cascade from
-- the run). deleteSessionCascade refuses first while a run of that session has not ended, like the live-run check for skill runs.
-- No new table: RLS (user_id) is unchanged.
-- Rollback (by hand): ALTER TABLE "workflow_runs" DROP CONSTRAINT "workflow_runs_session_id_fkey", ADD CONSTRAINT "workflow_runs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_sessions"("id");
ALTER TABLE "workflow_runs" DROP CONSTRAINT "workflow_runs_session_id_fkey";--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "work_sessions"("id") ON DELETE CASCADE;
