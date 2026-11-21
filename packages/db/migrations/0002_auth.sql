CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"password" text,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'security_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "two_factors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'security_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "email_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "image" text;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "two_factors" ADD CONSTRAINT "two_factors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Auth tables (B3.2). better-auth reads and writes them on the jobs role (BYPASSRLS), because it must
-- find the session or the user by email before app.user_id is known (A-17).
-- sessions / accounts / two_factors have user_id -> owner_only. verifications holds sign-in tokens with
-- no owner: RLS on, no policy and no grant for the app role (closed), so the app role never reads them.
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
    ELSIF t = 'verifications' THEN
      NULL; -- jobs role only
    ELSIF owned THEN
      EXECUTE format('CREATE POLICY owner_only ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t);
      IF t = 'audit_log' THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO orchesh_app', t);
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
$fn$;
--> statement-breakpoint
SELECT orchesh_secure_tables();
