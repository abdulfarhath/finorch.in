-- CORE2-5 (SPEC-5 §5.4, R-5 / R-6, amendments A1-A4; review D-rev20). The new columns sit on tables that already have
-- FORCE ROW LEVEL SECURITY and the owner_only policy (user_id = app.user_id, 0001 orchesh_secure_tables), so they are
-- covered by it; the one new table (controller_events, 6.) gets the same through orchesh_secure_tables() at the end.
-- Gate kind SETUP (A1) needs no SQL: gate_events.kind is text.
-- Rollback (by hand, no down migration): first move every needs_repair run to paused (or failed); only then restore the
-- 0004 trigger, else those rows can never move again. The enum value needs_repair STAYS (Postgres cannot drop an enum
-- value). Then drop controller_events, the new columns and runs_one_active_per_chat, and restore
-- runs_one_active_per_session (0014 SQL).

-- 1. Run state machine: needs_repair moves. Same table as RUN_TRANSITIONS in packages/db/src/runs.ts; change both.
CREATE OR REPLACE FUNCTION orchesh_run_status_check() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'queued' THEN
      RAISE EXCEPTION 'run % must start queued, not %', NEW.id, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.status = OLD.status THEN RETURN NEW; END IF;
  IF (OLD.status::text, NEW.status::text) NOT IN (
    ('queued', 'running'), ('queued', 'waiting_human'), ('queued', 'paused'), ('queued', 'failed'), ('queued', 'stopped'),
    ('running', 'waiting_human'), ('running', 'paused'), ('running', 'ready_to_submit'), ('running', 'needs_repair'),
    ('running', 'done'), ('running', 'failed'), ('running', 'stopped'),
    ('waiting_human', 'running'), ('waiting_human', 'paused'), ('waiting_human', 'failed'), ('waiting_human', 'stopped'),
    ('paused', 'running'), ('paused', 'waiting_human'), ('paused', 'failed'), ('paused', 'stopped'),
    ('ready_to_submit', 'running'), ('ready_to_submit', 'waiting_human'), ('ready_to_submit', 'paused'),
    ('ready_to_submit', 'done'), ('ready_to_submit', 'failed'), ('ready_to_submit', 'stopped'),
    ('needs_repair', 'running'), ('needs_repair', 'waiting_human'), ('needs_repair', 'paused'),
    ('needs_repair', 'failed'), ('needs_repair', 'stopped')
  ) THEN
    RAISE EXCEPTION 'run %: illegal status change % -> %', OLD.id, OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
-- 2. runs.chat_id: the chat a run belongs to (cards and the run slot go by it). Null for runs started outside a chat
-- (POST /api/runs, recorder import) and for old rows the backfill cannot place.
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "chat_id" uuid;--> statement-breakpoint
ALTER TABLE "runs" DROP CONSTRAINT IF EXISTS "runs_chat_id_chats_id_fk";--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_chat_id_chats_id_fk" FOREIGN KEY ("chat_id") REFERENCES "chats"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "runs_chat_id_idx" ON "runs" USING btree ("chat_id");--> statement-breakpoint
-- Backfill from the existing links: the chat's task run first, then its parked run (a parked run is paused or ended,
-- so it never meets the new slot index below; an active one is left unplaced rather than break the index).
UPDATE "runs" r SET "chat_id" = t."chat_id" FROM "chat_task_state" t WHERE t."run_id" = r."id" AND r."chat_id" IS NULL;--> statement-breakpoint
UPDATE "runs" r SET "chat_id" = t."chat_id" FROM "chat_task_state" t
  WHERE t."parked_run_id" = r."id" AND r."chat_id" IS NULL AND r."status" IN ('paused', 'done', 'failed', 'stopped');--> statement-breakpoint
-- 3. runs.tab_id (A4): the browser tab the run acts in, written once by the gateway from the first snapshot, and
-- runs.tab_origin: that snapshot's site (host). Chrome reuses tab ids after a browser restart, so a pin is used only
-- when the tab with that id is still on that site.
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "tab_id" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN IF NOT EXISTS "tab_origin" text;--> statement-breakpoint
-- 4. The run slot (R-5, RN-4): one active run per CHAT, not per work session. A run that waits (paused) does not hold
-- it; a run with no chat holds none. Replaces runs_one_active_per_session (0014).
DROP INDEX IF EXISTS "runs_one_active_per_session";--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "runs_one_active_per_chat" ON "runs" USING btree ("chat_id")
  WHERE "runs"."chat_id" IS NOT NULL AND "runs"."status" NOT IN ('done', 'failed', 'stopped', 'paused');--> statement-breakpoint
-- 5. R-6: the chat owns its agent and its skill (code name subagent, G8). Set when the chat's first run starts or its
-- skill is saved; a deleted agent or skill leaves the chat without one.
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "agent_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" ADD COLUMN IF NOT EXISTS "subagent_id" uuid;--> statement-breakpoint
ALTER TABLE "chats" DROP CONSTRAINT IF EXISTS "chats_agent_id_agents_id_fk";--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "chats" DROP CONSTRAINT IF EXISTS "chats_subagent_id_subagents_id_fk";--> statement-breakpoint
ALTER TABLE "chats" ADD CONSTRAINT "chats_subagent_id_subagents_id_fk" FOREIGN KEY ("subagent_id") REFERENCES "subagents"("id") ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chats_subagent_id_idx" ON "chats" USING btree ("subagent_id");--> statement-breakpoint
-- Backfill: the skill of the chat's task run (a replay of a saved skill), and that skill's agent.
UPDATE "chats" c SET "subagent_id" = s."subagent_id", "agent_id" = sa."agent_id"
  FROM "chat_task_state" t JOIN "runs" r ON r."id" = t."run_id" JOIN "skills" s ON s."id" = r."skill_id" JOIN "subagents" sa ON sa."id" = s."subagent_id"
  WHERE t."chat_id" = c."id" AND c."subagent_id" IS NULL;--> statement-breakpoint
-- 6. controller_events (CORE2-2 controller, idempotency): one row per user event id, so one user event (a button press
-- sent twice, a retried request) runs once. user_id defaults to the request's user (app_user_id(), 0001); owner_only
-- RLS. created_at is indexed for a later clean-up of rows older than 7 days. No value, no text of the user.
CREATE TABLE IF NOT EXISTS "controller_events" (
  "event_id" text NOT NULL,
  "user_id" uuid DEFAULT app_user_id() NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "controller_events_event_id_len" CHECK (char_length("event_id") BETWEEN 1 AND 200),
  PRIMARY KEY ("user_id", "event_id")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "controller_events_created_at_idx" ON "controller_events" USING btree ("created_at");--> statement-breakpoint
SELECT orchesh_secure_tables();
