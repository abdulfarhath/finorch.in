-- #15 PUBLIC API (decided by cloud agent, 8 Dec 2026; docs/log/DECISIONS_LOG.md D-api1..): per-user API keys, the
-- idempotency store, per-key rate windows, webhook endpoints and the webhook outbox. RLS (owner_only on user_id) via
-- orchesh_secure_tables(). Only the sha256 of a key is stored (never the key). A webhook secret is a vault envelope
-- (aad = row id) like a connector token. Number 0036: 0024..0035 are kept for the other lanes.
CREATE TABLE "public_api_keys" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "name" text NOT NULL,
  "prefix" text NOT NULL,
  "key_hash" text NOT NULL,
  "scopes" text[] NOT NULL,
  "rate_per_min" integer DEFAULT 120 NOT NULL,
  "last_used_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  CONSTRAINT "public_api_keys_prefix_unique" UNIQUE ("prefix"),
  CONSTRAINT "public_api_keys_hash_unique" UNIQUE ("key_hash"),
  CONSTRAINT "public_api_keys_hash_format" CHECK ("key_hash" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "public_api_keys_prefix_format" CHECK ("prefix" ~ '^[a-z0-9]{8}$'),
  CONSTRAINT "public_api_keys_name_len" CHECK (length("name") BETWEEN 1 AND 60),
  CONSTRAINT "public_api_keys_scopes_known" CHECK (cardinality("scopes") >= 1 AND "scopes" <@ ARRAY['runs:read', 'runs:write', 'skills:read', 'workflows:run', 'files:read']::text[]),
  CONSTRAINT "public_api_keys_rate" CHECK ("rate_per_min" BETWEEN 1 AND 6000)
);--> statement-breakpoint
CREATE INDEX "public_api_keys_user_idx" ON "public_api_keys" ("user_id");--> statement-breakpoint
CREATE TABLE "api_idempotency" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "key_id" uuid NOT NULL REFERENCES "public_api_keys"("id") ON DELETE CASCADE,
  "idem_key" text NOT NULL,
  "route" text NOT NULL,
  "request_hash" text NOT NULL,
  "status_code" integer,
  "response" jsonb,
  "expires_at" timestamp with time zone NOT NULL,
  CONSTRAINT "api_idempotency_key_unique" UNIQUE ("key_id", "idem_key")
);--> statement-breakpoint
CREATE INDEX "api_idempotency_user_idx" ON "api_idempotency" ("user_id");--> statement-breakpoint
CREATE INDEX "api_idempotency_expires_idx" ON "api_idempotency" ("expires_at");--> statement-breakpoint
CREATE TABLE "api_rate_windows" (
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "key_id" uuid NOT NULL REFERENCES "public_api_keys"("id") ON DELETE CASCADE,
  "window_start" timestamp with time zone NOT NULL,
  "hits" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "api_rate_windows_pk" PRIMARY KEY ("key_id", "window_start")
);--> statement-breakpoint
CREATE INDEX "api_rate_windows_user_idx" ON "api_rate_windows" ("user_id");--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "url" text NOT NULL,
  "secret_ciphertext" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "webhook_endpoints_url_https" CHECK ("url" ~ '^https://' AND length("url") <= 2048)
);--> statement-breakpoint
CREATE INDEX "webhook_endpoints_user_idx" ON "webhook_endpoints" ("user_id");--> statement-breakpoint
-- The outbox: one row per (endpoint, run status change), written by the trigger below in the SAME transaction as the
-- status change, so no event is lost and none is sent for a change that rolled back. `body` is fixed at the first
-- attempt so every retry sends the same bytes. No value is ever in it (R2): run id, status, gate kind only.
CREATE TABLE "webhook_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "endpoint_id" uuid NOT NULL REFERENCES "webhook_endpoints"("id") ON DELETE CASCADE,
  "run_id" uuid NOT NULL,
  "type" text NOT NULL,
  "run_status" text NOT NULL,
  "gate_kind" text,
  "body" text,
  "status" text DEFAULT 'pending' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_error" text,
  "delivered_at" timestamp with time zone,
  CONSTRAINT "webhook_events_status" CHECK ("status" IN ('pending', 'delivered', 'dead')),
  CONSTRAINT "webhook_events_type" CHECK ("type" IN ('run.queued', 'run.running', 'run.needs_owner', 'run.paused', 'run.done', 'run.failed', 'run.canceled')),
  CONSTRAINT "webhook_events_error_len" CHECK ("last_error" IS NULL OR length("last_error") <= 200)
);--> statement-breakpoint
CREATE INDEX "webhook_events_due_idx" ON "webhook_events" ("next_attempt_at") WHERE "status" = 'pending';--> statement-breakpoint
CREATE INDEX "webhook_events_user_idx" ON "webhook_events" ("user_id");--> statement-breakpoint
-- The API's word for a run status (lib/api/status.ts apiStatus is the same map; a unit row checks they agree).
CREATE FUNCTION api_run_status(s text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE s
    WHEN 'queued' THEN 'queued' WHEN 'running' THEN 'running'
    WHEN 'waiting_human' THEN 'needs_owner' WHEN 'ready_to_submit' THEN 'needs_owner' WHEN 'needs_repair' THEN 'needs_owner'
    WHEN 'paused' THEN 'paused' WHEN 'done' THEN 'done' WHEN 'failed' THEN 'failed' WHEN 'stopped' THEN 'canceled'
    ELSE NULL END
$$;--> statement-breakpoint
CREATE FUNCTION webhook_run_event() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  st text := api_run_status(NEW.status::text);
BEGIN
  IF st IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND api_run_status(OLD.status::text) IS NOT DISTINCT FROM st THEN RETURN NEW; END IF;
  -- The run's own status and its open gate AT the change (the API's needs_owner kind), not at the first send.
  INSERT INTO "webhook_events" ("user_id", "endpoint_id", "run_id", "type", "run_status", "gate_kind")
    SELECT e."user_id", e."id", NEW."id", 'run.' || st, NEW.status::text,
      (SELECT g."kind" FROM "gate_events" g WHERE g."run_id" = NEW."id" AND g."closed_at" IS NULL LIMIT 1)
    FROM "webhook_endpoints" e
    WHERE e."user_id" = NEW."user_id" AND e."active";
  RETURN NEW;
END
$fn$;--> statement-breakpoint
CREATE TRIGGER "runs_webhook_event" AFTER INSERT OR UPDATE OF "status" ON "runs"
  FOR EACH ROW EXECUTE FUNCTION webhook_run_event();--> statement-breakpoint
-- API-started runs: the key that started a run (the run page and the audit show "started by API key <name>").
ALTER TABLE "runs" ADD COLUMN "public_api_key_id" uuid REFERENCES "public_api_keys"("id") ON DELETE SET NULL;--> statement-breakpoint
SELECT orchesh_secure_tables();
