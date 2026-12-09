-- D-integ-api (decided by cloud integrator, 9 Dec 2026): (1) a run on a government portal owes the owner's own final act
-- (Submit, or the Pay / DSC / EVC that files it). The API and its webhooks report such a run `needs_owner` (gate kind
-- SUBMIT), never `done`, until that act is recorded: `gov_submit_owed` is set when the run's mode is decided (lib/gov.ts
-- applyRunMode, or the loop's live government-page check), `owner_submit_at` when the owner's own Submit step is
-- confirmed (engine/loop.ts confirmHuman). 0040's api_run_status(text) keeps its meaning; the trigger now uses the
-- two-argument map below. (2) A workflow run can be started by the public API (`trigger` 'api').
-- Rollback (by hand): restore 0040's webhook_run_event and trigger, drop api_run_status(text, boolean), drop the two
-- columns, put the old workflow_runs_trigger check back.
ALTER TABLE "runs" ADD COLUMN "gov_submit_owed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "owner_submit_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "workflow_runs" DROP CONSTRAINT "workflow_runs_trigger";--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD CONSTRAINT "workflow_runs_trigger" CHECK ("trigger" IN ('manual', 'schedule', 'chat', 'api'));--> statement-breakpoint
-- The API's word for a run status when the owner's government Submit is still owed (lib/api/status.ts apiStatusOf).
CREATE FUNCTION api_run_status(s text, submit_owed boolean) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN s = 'done' AND submit_owed THEN 'needs_owner' ELSE api_run_status(s) END
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION webhook_run_event() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  owed boolean := NEW."gov_submit_owed" AND NEW."owner_submit_at" IS NULL;
  st text := api_run_status(NEW.status::text, owed);
BEGIN
  IF st IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND api_run_status(OLD.status::text, OLD."gov_submit_owed" AND OLD."owner_submit_at" IS NULL) IS NOT DISTINCT FROM st THEN RETURN NEW; END IF;
  -- The run's own status and its open gate AT the change; a done run that still owes the owner's Submit names SUBMIT.
  INSERT INTO "webhook_events" ("user_id", "endpoint_id", "run_id", "type", "run_status", "gate_kind")
    SELECT e."user_id", e."id", NEW."id", 'run.' || st, NEW.status::text,
      COALESCE((SELECT g."kind" FROM "gate_events" g WHERE g."run_id" = NEW."id" AND g."closed_at" IS NULL LIMIT 1),
        CASE WHEN owed AND NEW.status::text = 'done' THEN 'SUBMIT' END)
    FROM "webhook_endpoints" e
    WHERE e."user_id" = NEW."user_id" AND e."active";
  RETURN NEW;
END
$fn$;--> statement-breakpoint
DROP TRIGGER "runs_webhook_event" ON "runs";--> statement-breakpoint
CREATE TRIGGER "runs_webhook_event" AFTER INSERT OR UPDATE OF "status", "gov_submit_owed", "owner_submit_at" ON "runs"
  FOR EACH ROW EXECUTE FUNCTION webhook_run_event();
