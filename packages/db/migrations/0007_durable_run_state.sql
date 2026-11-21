CREATE TABLE "page_clients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sig" text NOT NULL,
	"client_id" uuid NOT NULL,
	CONSTRAINT "page_clients_sig_client_id_unique" UNIQUE("sig","client_id")
);
--> statement-breakpoint
CREATE TABLE "page_text_hashes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'eval_data' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sig" text NOT NULL,
	"hash" text NOT NULL,
	"client_id" uuid NOT NULL,
	CONSTRAINT "page_text_hashes_sig_hash_client_id_unique" UNIQUE("sig","hash","client_id")
);
--> statement-breakpoint
CREATE TABLE "run_jwt_uses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'security_logs' NOT NULL,
	"delete_after" timestamp with time zone DEFAULT now() + interval '2 years',
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"jti" uuid NOT NULL,
	CONSTRAINT "run_jwt_uses_jti_unique" UNIQUE("jti")
);
--> statement-breakpoint
ALTER TABLE "run_steps" ADD COLUMN "position" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "loop_state" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Same function as 0006 with three more jobs-only tables (no owner column, rows of every user): run_jwt_uses
-- (single-use WebSocket JWT ids, written by the gateway on the jobs pool) and page_clients / page_text_hashes
-- (static text counters, written by the engine on the jobs pool like page_signatures). The app role gets nothing.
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
    ELSIF t IN ('verifications', 'blob_deletes', 'run_jwt_uses', 'page_clients', 'page_text_hashes') THEN
      NULL; -- jobs role only
    ELSIF owned THEN
      EXECUTE format('CREATE POLICY owner_only ON %I USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())', t);
      IF t = 'audit_log' THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO orchesh_app', t);
      ELSIF t = 'audit_anchors' THEN
        EXECUTE format('GRANT SELECT ON %I TO orchesh_app', t); -- written by the retention job only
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
