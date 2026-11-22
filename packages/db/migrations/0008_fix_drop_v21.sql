-- FX1.1 (fix kit v3, DATA_MODEL §1): drop what plan v2.1 added and v3 removes (F-05, F-09, F-17).
-- Old rows are test data (CARRY_OVER §1): runs and everything tied to clients are deleted, not migrated.
-- Also recreates the enum types whose values changed in packages/shared/src/enums.ts (AUDIT.md X3, X4).

-- 1. Rows that depend on tables or values that go away.
DELETE FROM evidence;--> statement-breakpoint
DELETE FROM gate_events;--> statement-breakpoint
DELETE FROM run_steps;--> statement-breakpoint
UPDATE ai_usage SET run_id = NULL WHERE run_id IS NOT NULL;--> statement-breakpoint
DELETE FROM deadlines;--> statement-breakpoint
DELETE FROM runs;--> statement-breakpoint
DELETE FROM tasks;--> statement-breakpoint
DELETE FROM teach_sessions;--> statement-breakpoint
DELETE FROM consents;--> statement-breakpoint
DELETE FROM documents;--> statement-breakpoint
DELETE FROM client_fields;--> statement-breakpoint
DELETE FROM pii_vault;--> statement-breakpoint
DELETE FROM page_clients;--> statement-breakpoint
DELETE FROM page_text_hashes;--> statement-breakpoint
DELETE FROM ai_usage WHERE purpose = 'eval';--> statement-breakpoint
DELETE FROM ai_models WHERE purpose = 'eval';--> statement-breakpoint

-- 2. Tables (F-05 clients, tasks, deadlines; F-17 incidents, hash-chain anchors).
DROP TABLE deadlines;--> statement-breakpoint
ALTER TABLE runs DROP COLUMN task_id;--> statement-breakpoint
DROP TABLE tasks;--> statement-breakpoint
DROP TABLE consents;--> statement-breakpoint
DROP TABLE documents;--> statement-breakpoint
DROP TABLE client_fields;--> statement-breakpoint
ALTER TABLE pii_vault DROP COLUMN client_id;--> statement-breakpoint
ALTER TABLE teach_sessions DROP COLUMN client_id;--> statement-breakpoint
DROP TABLE clients;--> statement-breakpoint
DROP TABLE incidents;--> statement-breakpoint
DROP TABLE audit_anchors;--> statement-breakpoint

-- 3. Columns (runs.task_id went above, with its unique index). A training run has no skill until its steps are saved.
ALTER TABLE runs DROP COLUMN autonomy_level;--> statement-breakpoint
ALTER TABLE runs ALTER COLUMN skill_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE runs ADD COLUMN goal text;--> statement-breakpoint
ALTER TABLE skills DROP COLUMN autonomy_level;--> statement-breakpoint
ALTER TABLE skills DROP COLUMN clean_run_count;--> statement-breakpoint
ALTER TABLE run_steps DROP COLUMN tier;--> statement-breakpoint
ALTER TABLE audit_log DROP COLUMN prev_hash;--> statement-breakpoint
ALTER TABLE audit_log DROP COLUMN hash;--> statement-breakpoint
ALTER TABLE extension_sessions ALTER COLUMN status DROP DEFAULT;--> statement-breakpoint
ALTER TABLE extension_sessions ALTER COLUMN status TYPE text USING status::text;--> statement-breakpoint
ALTER TABLE extension_sessions ALTER COLUMN status SET DEFAULT 'active';--> statement-breakpoint
-- gate_events.kind: text while the v2.1 hand-over kinds (BLOCKED, MISSING_DATA, PORTAL_DOWN) are still stored (FX7.1).
ALTER TABLE gate_events ALTER COLUMN kind TYPE text USING kind::text;--> statement-breakpoint
-- users.settings: no autonomy default; one retention setting (F-17).
UPDATE users SET settings = (settings - 'defaultAutonomy') || '{"sessionRetentionDays": 90}'::jsonb;--> statement-breakpoint
ALTER TABLE users ALTER COLUMN settings SET DEFAULT '{"monthlyTokenLimit": 2000000, "alertPct": 80, "sessionRetentionDays": 90}'::jsonb;--> statement-breakpoint

-- Static-text counters: per work session instead of per client (the rows were deleted above).
ALTER TABLE page_clients RENAME TO page_sessions;--> statement-breakpoint
ALTER TABLE page_sessions RENAME COLUMN client_id TO session_id;--> statement-breakpoint
ALTER TABLE page_sessions RENAME CONSTRAINT page_clients_sig_client_id_unique TO page_sessions_sig_session_id_unique;--> statement-breakpoint
ALTER TABLE page_sessions RENAME CONSTRAINT page_clients_pkey TO page_sessions_pkey;--> statement-breakpoint
ALTER TABLE page_text_hashes RENAME COLUMN client_id TO session_id;--> statement-breakpoint
ALTER TABLE page_text_hashes RENAME CONSTRAINT page_text_hashes_sig_hash_client_id_unique TO page_text_hashes_sig_hash_session_id_unique;--> statement-breakpoint
ALTER TABLE page_signatures RENAME COLUMN client_count TO session_count;--> statement-breakpoint

-- Retention class and legal hold on every table (F-17). delete_after stays only where a row expires on its own:
-- run_jwt_uses (token exp + 60 s) and page_text_hashes (90-day candidates). work_sessions gets one in FX1.2.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'retention_class' LOOP
    EXECUTE format('ALTER TABLE %I DROP COLUMN retention_class', t);
  END LOOP;
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'legal_hold' LOOP
    EXECUTE format('ALTER TABLE %I DROP COLUMN legal_hold', t);
  END LOOP;
  FOR t IN SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'delete_after'
      AND table_name NOT IN ('run_jwt_uses', 'page_text_hashes') LOOP
    EXECUTE format('ALTER TABLE %I DROP COLUMN delete_after', t);
  END LOOP;
END $$;--> statement-breakpoint
ALTER TABLE run_jwt_uses ALTER COLUMN delete_after DROP DEFAULT;--> statement-breakpoint
ALTER TABLE page_text_hashes ALTER COLUMN delete_after DROP DEFAULT;--> statement-breakpoint

-- 4. Enum types no column uses any more.
DROP TYPE retention_class;--> statement-breakpoint
DROP TYPE autonomy;--> statement-breakpoint
DROP TYPE task_status;--> statement-breakpoint
DROP TYPE value_source;--> statement-breakpoint
DROP TYPE tier;--> statement-breakpoint
DROP TYPE extension_session_status;--> statement-breakpoint
DROP TYPE card;--> statement-breakpoint

-- 5. Enum types whose values changed (enums.ts v3). Old values are mapped (FIX_DECISIONS_TAKEN D-02, D-03).
ALTER TYPE run_mode RENAME TO run_mode_old;--> statement-breakpoint
CREATE TYPE run_mode AS ENUM('training', 'replay', 'demo', 'prepare');--> statement-breakpoint
ALTER TABLE runs ALTER COLUMN mode DROP DEFAULT;--> statement-breakpoint
ALTER TABLE runs ALTER COLUMN mode TYPE run_mode
  USING (CASE mode::text WHEN 'autofill' THEN 'replay' ELSE 'prepare' END)::run_mode;--> statement-breakpoint
ALTER TABLE runs ALTER COLUMN mode SET DEFAULT 'prepare';--> statement-breakpoint
DROP TYPE run_mode_old;--> statement-breakpoint

ALTER TYPE ai_purpose RENAME TO ai_purpose_old;--> statement-breakpoint
CREATE TYPE ai_purpose AS ENUM('route', 'explore', 'repair', 'tidy', 'legality', 'summary', 'chat');--> statement-breakpoint
ALTER TABLE ai_usage ALTER COLUMN purpose TYPE ai_purpose USING (CASE purpose::text
  WHEN 'resolve' THEN 'repair' WHEN 'recipe_write' THEN 'tidy' WHEN 'legality_proposal' THEN 'legality'
  WHEN 'orchestrator' THEN 'route' WHEN 'change_summary' THEN 'summary' END)::ai_purpose;--> statement-breakpoint
ALTER TABLE ai_models ALTER COLUMN purpose TYPE ai_purpose USING (CASE purpose::text
  WHEN 'resolve' THEN 'repair' WHEN 'recipe_write' THEN 'tidy' WHEN 'legality_proposal' THEN 'legality'
  WHEN 'orchestrator' THEN 'route' WHEN 'change_summary' THEN 'summary' END)::ai_purpose;--> statement-breakpoint
DROP TYPE ai_purpose_old;--> statement-breakpoint

ALTER TYPE step_method RENAME TO step_method_old;--> statement-breakpoint
CREATE TYPE step_method AS ENUM('replay', 'cache', 'rule', 'ai', 'repair', 'human');--> statement-breakpoint
ALTER TABLE run_steps ALTER COLUMN method TYPE step_method USING method::text::step_method;--> statement-breakpoint
DROP TYPE step_method_old;--> statement-breakpoint

ALTER TYPE evidence_kind RENAME TO evidence_kind_old;--> statement-breakpoint
CREATE TYPE evidence_kind AS ENUM('screenshot', 'receipt', 'download');--> statement-breakpoint
ALTER TABLE evidence ALTER COLUMN kind TYPE evidence_kind USING kind::text::evidence_kind;--> statement-breakpoint
DROP TYPE evidence_kind_old;--> statement-breakpoint

DROP TYPE gate_kind;--> statement-breakpoint
CREATE TYPE gate_kind AS ENUM('LOGIN', 'CAPTCHA', 'OTP', 'AADHAAR', 'GSK', 'DSC', 'EVC', 'PAYMENT', 'SUBMIT');--> statement-breakpoint

-- 6. RLS function: same as 0007 with page_clients renamed and audit_anchors gone.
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
$fn$;--> statement-breakpoint
SELECT orchesh_secure_tables();
