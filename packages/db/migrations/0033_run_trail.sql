-- Lane rules #11 (8 Dec 2026): the per-run audit trail. One row per step event of a run: the action, the target's
-- saved LABEL, the value's NAME (session.x, never the value), the outcome, the time taken and a short repair note.
-- R2/R3: no column can hold a typed value: value_name is checked against the name pattern, labels are saved static
-- labels cut to 120 characters, and the shot columns are reserved for a MASKED screenshot only (a shot key without
-- shot_masked is refused by the table itself). Rows go with their run (ON DELETE CASCADE) and by the user's
-- `users.settings.trailRetentionDays` (retention job, default 90; 0 = only while the run exists).
-- RLS (owner_only on user_id) via orchesh_secure_tables(); the app role may only read and append (like audit_log),
-- the jobs role (retention) and the ON DELETE CASCADE of a run delete the rows. Rollback (by hand): DROP TABLE run_trail;
-- NOTE: drizzle applies migrations by the journal `when`, not by file name. Later lanes must give theirs a `when`
-- greater than 1797000000000 (this one's).
CREATE TABLE "run_trail" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "seq" integer NOT NULL,
  "step_id" text,
  "action" text NOT NULL,
  "target_label" text,
  "value_name" text,
  "outcome" text NOT NULL,
  "ms" integer,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  "repair_note" text,
  "shot_key" text,
  "shot_masked" boolean DEFAULT false NOT NULL,
  CONSTRAINT "run_trail_run_id_seq_unique" UNIQUE ("run_id", "seq"),
  CONSTRAINT "run_trail_action_check" CHECK ("action" ~ '^[A-Z_]{2,24}$'),
  CONSTRAINT "run_trail_outcome_check" CHECK ("outcome" ~ '^[a-z_]{2,24}$'),
  CONSTRAINT "run_trail_value_name_check" CHECK ("value_name" IS NULL OR "value_name" ~ '^(session|file)\.[a-z][a-z0-9_]{0,59}$'),
  CONSTRAINT "run_trail_len" CHECK ((target_label IS NULL OR length("target_label") <= 120) AND (repair_note IS NULL OR length("repair_note") <= 200)),
  -- reserved: masked step screenshot, filled only when lane/quality's masking is merged; never an unmasked image
  CONSTRAINT "run_trail_shot_masked" CHECK ("shot_key" IS NULL OR "shot_masked")
);--> statement-breakpoint
CREATE INDEX "run_trail_user_at_idx" ON "run_trail" ("user_id", "at");--> statement-breakpoint
-- orchesh_secure_tables() re-grants every table at each later migration, so run_trail's append-only grant (like audit_log)
-- lives in the function itself: same as 0008's, with `IF t IN ('audit_log', 'run_trail')`.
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
      IF t IN ('audit_log', 'run_trail') THEN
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
$fn$;--> statement-breakpoint
SELECT orchesh_secure_tables();
