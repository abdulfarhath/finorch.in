CREATE TYPE "public"."run_mode" AS ENUM('autofill', 'prepare_check');--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "mode" "run_mode" DEFAULT 'prepare_check' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "confirmed_step_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "gate_events_one_open_per_run" ON "gate_events" USING btree ("run_id") WHERE "gate_events"."closed_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "runs_one_active_per_task" ON "runs" USING btree ("task_id") WHERE "runs"."status" not in ('done', 'failed', 'stopped');--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_run_id_step_id_unique" UNIQUE("run_id","step_id");--> statement-breakpoint
-- Run state machine (CLAUDE.md §6: in Postgres). Same table as RUN_TRANSITIONS in packages/db/src/runs.ts;
-- change both together. A new run starts `queued`; any other status change must be a legal pair,
-- so a bug or a raw UPDATE cannot move a finished run or skip a state.
CREATE FUNCTION orchesh_run_status_check() RETURNS trigger LANGUAGE plpgsql AS $fn$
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
    ('running', 'waiting_human'), ('running', 'paused'), ('running', 'ready_to_submit'),
    ('running', 'done'), ('running', 'failed'), ('running', 'stopped'),
    ('waiting_human', 'running'), ('waiting_human', 'paused'), ('waiting_human', 'failed'), ('waiting_human', 'stopped'),
    ('paused', 'running'), ('paused', 'waiting_human'), ('paused', 'failed'), ('paused', 'stopped'),
    ('ready_to_submit', 'running'), ('ready_to_submit', 'waiting_human'), ('ready_to_submit', 'paused'),
    ('ready_to_submit', 'done'), ('ready_to_submit', 'failed'), ('ready_to_submit', 'stopped')
  ) THEN
    RAISE EXCEPTION 'run %: illegal status change % -> %', OLD.id, OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER runs_status_check BEFORE INSERT OR UPDATE OF status ON runs
  FOR EACH ROW EXECUTE FUNCTION orchesh_run_status_check();
