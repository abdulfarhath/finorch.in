CREATE TABLE "audit_anchors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"hash" text NOT NULL,
	CONSTRAINT "audit_anchors_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "blob_deletes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid,
	"retention_class" "retention_class" DEFAULT 'account' NOT NULL,
	"delete_after" timestamp with time zone,
	"legal_hold" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"key" text NOT NULL,
	CONSTRAINT "blob_deletes_key_unique" UNIQUE("key")
);
--> statement-breakpoint
ALTER TABLE "audit_anchors" ADD CONSTRAINT "audit_anchors_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Same function as 0002 with two new branches: audit_anchors is read-only for the app role (the retention job
-- on the jobs role moves the anchor, so a user request cannot rewrite where the chain starts); blob_deletes
-- has no owner column and holds blob keys of every user, so it is closed to the app role like verifications.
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
    ELSIF t IN ('verifications', 'blob_deletes') THEN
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
