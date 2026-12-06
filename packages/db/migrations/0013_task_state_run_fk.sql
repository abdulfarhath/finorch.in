-- Review fix 1: chat_task_state.run_id (0011) referenced runs with no ON DELETE, so deleteSessionCascade (session
-- delete, retention job) failed with a foreign key error once a chat had a task. The link is set to null when its run
-- is deleted (the row keeps the chat's goal and site), and run_id gets an index (markTaskDone looks rows up by it).
-- Number 0013: 0012 is taken by a parallel lane. No new table, so no orchesh_secure_tables() call.
ALTER TABLE "chat_task_state" DROP CONSTRAINT IF EXISTS "chat_task_state_run_id_fkey";--> statement-breakpoint
ALTER TABLE "chat_task_state" DROP CONSTRAINT IF EXISTS "chat_task_state_run_id_runs_id_fk";--> statement-breakpoint
ALTER TABLE "chat_task_state" ADD CONSTRAINT "chat_task_state_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "runs"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_task_state_run_id_idx" ON "chat_task_state" USING btree ("run_id");
