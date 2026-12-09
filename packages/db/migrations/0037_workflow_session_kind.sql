-- #5 WORKFLOWS (D-wf1): each workflow run keeps its values in its OWN work session, kind 'workflow'. `defaultWorkSession`
-- (the newest session that is not the profile one) skips it, so a workflow run never becomes the session of a chat order.
-- No new table: the RLS of work_sessions (user_id) is unchanged.
-- Rollback (by hand): ALTER TABLE "work_sessions" DROP CONSTRAINT "work_sessions_kind_check", ADD CONSTRAINT "work_sessions_kind_check" CHECK ("kind" IN ('work', 'profile'));
ALTER TABLE "work_sessions" DROP CONSTRAINT "work_sessions_kind_check";--> statement-breakpoint
ALTER TABLE "work_sessions" ADD CONSTRAINT "work_sessions_kind_check" CHECK ("kind" IN ('work', 'profile', 'workflow'));
