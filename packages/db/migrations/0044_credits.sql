-- Credits + metering (credits plan, D-credits1..6; owner approved building it, 15 Dec 2026; no payments, no gateway).
-- 1 credit = US$0.001 of FINORCH's own direct cost (AI tokens at list price, live-browser compute, stream data).
--   price_book    : list prices, one row per resource + unit + valid_from (a price change = one new row). Global: the app
--                   role reads, the jobs role writes (orchesh_secure_tables, no user_id).
--   plans         : Free / Starter / Pro / Business / Top-up (D3, INR per month, excl. 18% GST). Global, read only.
--   subscriptions : a user's plan. provider + provider_id stay NULL (D6: no payment provider is built). The app role may
--                   only READ it (no user can give themselves a plan); the jobs role (an owner tool, later payments) writes.
--   credit_ledger : append-only (app role: SELECT + INSERT, like audit_log). Balance = sum(amount). kind:
--                   grant (monthly plan credits), topup (a bought pack; never written by the app role: restrictive policy),
--                   reserve / release (a run's hold and its return), charge (what a run used), refund (D5), expire.
--                   idempotency_key is unique: every write of the engine is safe to repeat.
--   runs          : credits_reserved (the run's hold so far = its cap), credits_charged (set once at the final status),
--                   credits_mode (byok / platform at reserve time; NULL = the run is not metered: flag off).
-- RLS: owner_only on user_id via orchesh_secure_tables() (0001), redefined below with credit_ledger append-only and
-- subscriptions read-only for the app role.
-- NOTE: the cloud-browser branch may also add a 0044; at merge the later one is renumbered (journal `when` decides order).
-- Rollback (by hand): DROP TABLE credit_ledger, subscriptions, plans, price_book; ALTER TABLE runs DROP COLUMN the three
-- credits columns; restore 0033's orchesh_secure_tables().
CREATE TABLE "price_book" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "resource" text NOT NULL,
  "unit" text NOT NULL,
  "usd_per_unit" numeric(14, 6) NOT NULL,
  "valid_from" timestamp with time zone NOT NULL,
  CONSTRAINT "price_book_resource_unit_from_unique" UNIQUE ("resource", "unit", "valid_from"),
  CONSTRAINT "price_book_unit_known" CHECK ("unit" IN ('mtok_input', 'mtok_cache_write', 'mtok_cache_read', 'mtok_output', 'start', 'minute', 'gb')),
  CONSTRAINT "price_book_usd" CHECK ("usd_per_unit" >= 0),
  CONSTRAINT "price_book_resource" CHECK (char_length("resource") BETWEEN 1 AND 80)
);--> statement-breakpoint
-- List prices (US$ per 1M tokens; prompt <= 100K tokens; a longer prompt is 5x, applied in code): Opus 5.5 4 / 5 / 0.20 / 20,
-- Sonnet 5.5 2 / 2.5 / 0.10 / 10, Haiku 5.5 0.10 / 0.125 / 0.01 / 0.50. Live browser: 5 credits to start, 1 per minute.
-- Stream data is in the per-minute price for now (0 per GB; its own row so a price can be set later without code).
INSERT INTO "price_book" ("resource", "unit", "usd_per_unit", "valid_from") VALUES
  ('claude-opus-5-5', 'mtok_input', 4, '2026-12-01T00:00:00Z'),
  ('claude-opus-5-5', 'mtok_cache_write', 5, '2026-12-01T00:00:00Z'),
  ('claude-opus-5-5', 'mtok_cache_read', 0.20, '2026-12-01T00:00:00Z'),
  ('claude-opus-5-5', 'mtok_output', 20, '2026-12-01T00:00:00Z'),
  ('claude-sonnet-5-5', 'mtok_input', 2, '2026-12-01T00:00:00Z'),
  ('claude-sonnet-5-5', 'mtok_cache_write', 2.5, '2026-12-01T00:00:00Z'),
  ('claude-sonnet-5-5', 'mtok_cache_read', 0.10, '2026-12-01T00:00:00Z'),
  ('claude-sonnet-5-5', 'mtok_output', 10, '2026-12-01T00:00:00Z'),
  ('claude-haiku-5-5', 'mtok_input', 0.10, '2026-12-01T00:00:00Z'),
  ('claude-haiku-5-5', 'mtok_cache_write', 0.125, '2026-12-01T00:00:00Z'),
  ('claude-haiku-5-5', 'mtok_cache_read', 0.01, '2026-12-01T00:00:00Z'),
  ('claude-haiku-5-5', 'mtok_output', 0.50, '2026-12-01T00:00:00Z'),
  ('browser', 'start', 0.005, '2026-12-01T00:00:00Z'),
  ('browser', 'minute', 0.001, '2026-12-01T00:00:00Z'),
  ('stream', 'gb', 0, '2026-12-01T00:00:00Z');--> statement-breakpoint
CREATE TABLE "plans" (
  "id" text PRIMARY KEY NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "name" text NOT NULL,
  "kind" text NOT NULL,
  "credits" integer NOT NULL,
  "price_inr" integer NOT NULL,
  "valid_months" integer,
  "sort" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  CONSTRAINT "plans_kind" CHECK ("kind" IN ('monthly', 'topup')),
  CONSTRAINT "plans_numbers" CHECK ("credits" >= 0 AND "price_inr" >= 0),
  CONSTRAINT "plans_topup_valid" CHECK (("kind" = 'topup') = ("valid_months" IS NOT NULL) AND ("valid_months" IS NULL OR "valid_months" BETWEEN 1 AND 60))
);--> statement-breakpoint
-- D3 (INR per month, excl. 18% GST): Free 0 / 500, Starter 999 / 3,400, Pro 2,999 / 10,000, Business 7,999 / 27,000;
-- Top-up pack 349 / 1,000, valid 12 months.
INSERT INTO "plans" ("id", "name", "kind", "credits", "price_inr", "valid_months", "sort") VALUES
  ('free', 'Free', 'monthly', 500, 0, NULL, 0),
  ('starter', 'Starter', 'monthly', 3400, 999, NULL, 1),
  ('pro', 'Pro', 'monthly', 10000, 2999, NULL, 2),
  ('business', 'Business', 'monthly', 27000, 7999, NULL, 3),
  ('topup', 'Top-up pack', 'topup', 1000, 349, 12, 4);--> statement-breakpoint
CREATE TABLE "subscriptions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "plan_id" text NOT NULL REFERENCES "plans"("id"),
  "status" text DEFAULT 'active' NOT NULL,
  "period_start" timestamp with time zone DEFAULT now() NOT NULL,
  "period_end" timestamp with time zone,
  "provider" text,
  "provider_id" text,
  CONSTRAINT "subscriptions_status" CHECK ("status" IN ('active', 'cancelled', 'expired')),
  CONSTRAINT "subscriptions_provider_id" CHECK ("provider_id" IS NULL OR "provider" IS NOT NULL)
);--> statement-breakpoint
CREATE UNIQUE INDEX "subscriptions_one_active" ON "subscriptions" ("user_id") WHERE "status" = 'active';--> statement-breakpoint
CREATE TABLE "credit_ledger" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "kind" text NOT NULL,
  "amount" integer NOT NULL,
  "run_id" uuid REFERENCES "runs"("id") ON DELETE SET NULL,
  "idempotency_key" text NOT NULL,
  "note" text,
  "expires_at" timestamp with time zone,
  CONSTRAINT "credit_ledger_idempotency_key_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "credit_ledger_kind" CHECK ("kind" IN ('grant', 'topup', 'reserve', 'release', 'charge', 'refund', 'expire')),
  CONSTRAINT "credit_ledger_sign" CHECK (("kind" IN ('grant', 'topup', 'release', 'refund') AND "amount" >= 0) OR ("kind" IN ('reserve', 'charge', 'expire') AND "amount" <= 0)),
  CONSTRAINT "credit_ledger_key_len" CHECK (char_length("idempotency_key") BETWEEN 1 AND 120),
  CONSTRAINT "credit_ledger_note_len" CHECK ("note" IS NULL OR char_length("note") <= 200)
);--> statement-breakpoint
CREATE INDEX "credit_ledger_user_created_idx" ON "credit_ledger" ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX "credit_ledger_run_idx" ON "credit_ledger" ("run_id");--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "credits_reserved" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "credits_charged" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "credits_mode" text;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_credits" CHECK ("credits_reserved" >= 0 AND ("credits_charged" IS NULL OR "credits_charged" >= 0) AND ("credits_mode" IS NULL OR "credits_mode" IN ('byok', 'platform')));--> statement-breakpoint
-- Same as 0033's, with credit_ledger append-only (like audit_log, run_trail) and subscriptions read-only for the app role.
CREATE OR REPLACE FUNCTION orchesh_secure_tables() RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  t text;
  owned boolean;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS owner_only ON %I', t);
    EXECUTE format('DROP POLICY IF EXISTS read_all ON %I', t);
    EXECUTE format('REVOKE ALL ON %I FROM orchesh_app', t);
    EXECUTE format('GRANT ALL ON %I TO orchesh_jobs', t);
    owned := EXISTS (
      SELECT FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = t AND column_name = 'user_id'
    );
    IF t = 'users' THEN
      EXECUTE format('CREATE POLICY owner_only ON %I USING (id = app_user_id()) WITH CHECK (id = app_user_id())', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO orchesh_app', t);
    ELSIF t IN ('verifications', 'blob_deletes', 'run_jwt_uses', 'page_sessions', 'page_text_hashes') THEN
      NULL; -- jobs role only
    ELSIF owned THEN
      EXECUTE format('CREATE POLICY owner_only ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t);
      IF t IN ('audit_log', 'run_trail', 'credit_ledger') THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO orchesh_app', t);
      ELSIF t = 'subscriptions' THEN
        EXECUTE format('GRANT SELECT ON %I TO orchesh_app', t);
      ELSIF t = 'pii_vault' THEN
        EXECUTE format('GRANT SELECT, INSERT, DELETE ON %I TO orchesh_app', t);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO orchesh_app', t);
      END IF;
    ELSE
      EXECUTE format('CREATE POLICY read_all ON %I FOR SELECT USING (true)', t);
      EXECUTE format('GRANT SELECT ON %I TO orchesh_app', t);
    END IF;
  END LOOP;
END
$fn$;--> statement-breakpoint
SELECT orchesh_secure_tables();--> statement-breakpoint
-- D6 + D-credits: the app role never mints bought credits (no payments are built). AND-ed with owner_only (restrictive).
CREATE POLICY "credit_ledger_app_no_topup" ON "credit_ledger" AS RESTRICTIVE FOR INSERT TO orchesh_app WITH CHECK ("kind" <> 'topup');
