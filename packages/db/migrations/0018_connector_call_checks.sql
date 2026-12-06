-- D-rev13 (C1 review): a send call keeps a stamp of each value it names (the value's existing hash: session_values
-- text_hash / session_files sha256; never a value) taken when the approve card was posted, so a Yes after the values
-- changed is refused. A pending call older than 30 minutes is closed as 'expired' when someone presses Yes.
ALTER TABLE "connector_calls" ADD COLUMN "value_stamps" jsonb;--> statement-breakpoint
ALTER TABLE "connector_calls" DROP CONSTRAINT "connector_calls_status";--> statement-breakpoint
ALTER TABLE "connector_calls" ADD CONSTRAINT "connector_calls_status" CHECK ("status" IN ('pending', 'running', 'done', 'declined', 'failed', 'expired'));
