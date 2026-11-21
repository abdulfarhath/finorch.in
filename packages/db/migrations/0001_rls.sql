-- Roles, RLS and the vault access function (docs/10 §3).
-- orchesh_app  : the web app. RLS applies. Login password is set by `pnpm db:migrate` from APP_DATABASE_URL.
-- orchesh_jobs : retention / terms-watch / reminder jobs and writes to global tables. Bypasses RLS.
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orchesh_app') THEN CREATE ROLE orchesh_app NOLOGIN; END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'orchesh_jobs') THEN CREATE ROLE orchesh_jobs NOLOGIN BYPASSRLS; END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO orchesh_app, orchesh_jobs;
--> statement-breakpoint
-- The user of the current request. Not set -> NULL -> no rows match (fail closed).
CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;
--> statement-breakpoint
-- Enable + force RLS, set the policy and the app-role grants on every table in `public`.
-- Idempotent. Every later migration that adds a table ends with: SELECT orchesh_secure_tables();
--   users                -> own row only (id)
--   table with user_id   -> own rows only; audit_log is insert-only; pii_vault has no UPDATE
--   table without user_id-> global: app role reads, jobs role writes
-- Policies have no TO clause, so they also bind the table owner (FORCE) when it is not a superuser.
CREATE FUNCTION orchesh_secure_tables() RETURNS void LANGUAGE plpgsql AS $fn$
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
--> statement-breakpoint
-- Vault access function: the only way the app role can replace a ciphertext (re-encrypt, value edit).
-- Runs as the table owner, but only touches the row of the current user.
CREATE FUNCTION vault_set_ciphertext(p_token uuid, p_ciphertext text, p_data_key_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $fn$
BEGIN
  UPDATE pii_vault
     SET ciphertext = p_ciphertext, data_key_id = p_data_key_id, updated_at = now()
   WHERE token = p_token AND user_id = app_user_id();
  RETURN FOUND;
END
$fn$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION vault_set_ciphertext(uuid, text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION vault_set_ciphertext(uuid, text, text) TO orchesh_app;
