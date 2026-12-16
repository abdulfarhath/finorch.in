-- D-cloudrun11 (SHORTCUTS 409 closed): more than one web process. A live-browser task is owned by the web process that holds
-- its host link (the process that launched it until the host dials, then the one the host dialled, then the one it redials).
-- browser_tasks.owner: that process's id (FINORCH_PROCESS_ID, or a random id per boot); owner_seen_at: its heartbeat (every
--   15 s, only for the tasks it really holds). Control for a run (takeover, stop, viewer frames) arriving on another process is
--   relayed to the owner over Postgres LISTEN/NOTIFY keyed by the task id. At boot a process ends only the open tasks it owned
--   itself (none that may still redial); a task whose owner stopped beating for 90 s is ended by any process (one UPDATE) and
--   its run paused (host_lost) or failed (not_started).
-- RLS: browser_tasks stays owned (owner_only, 0045); orchesh_secure_tables() is run again as every migration does.
-- Rollback (by hand): DROP INDEX browser_tasks_owner_idx; ALTER TABLE browser_tasks DROP COLUMN owner_seen_at, DROP COLUMN owner.
ALTER TABLE "browser_tasks" ADD COLUMN "owner" text;--> statement-breakpoint
ALTER TABLE "browser_tasks" ADD COLUMN "owner_seen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "browser_tasks" ADD CONSTRAINT "browser_tasks_owner" CHECK ("owner" IS NULL OR char_length("owner") BETWEEN 1 AND 64);--> statement-breakpoint
CREATE INDEX "browser_tasks_owner_idx" ON "browser_tasks" ("owner_seen_at") WHERE "status" <> 'ended';--> statement-breakpoint
SELECT orchesh_secure_tables();
