-- Feature #12 (lane/pwmgr, 8 Dec 2026): password-manager login sources (Bitwarden, 1Password) next to the FINORCH
-- vault. One row per user and manager. The manager's credentials (an API token, a Connect token) are a vault envelope
-- (aad = row id), never plain text; the AI never sees them (R2). `config` holds only non-secret settings (a server
-- URL, a vault id). Which source wins at a login (vault or manager) is users.settings.loginSource (no column).
-- Disconnect deletes the row: the sealed token is gone with it. RLS (owner_only on user_id) via orchesh_secure_tables().
CREATE TABLE "password_sources" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "provider" text NOT NULL,
  "status" text DEFAULT 'connected' NOT NULL,
  "account_label" text,
  "token_ciphertext" text NOT NULL,
  "config" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "last_used_at" timestamp with time zone,
  "last_checked_at" timestamp with time zone,
  CONSTRAINT "password_sources_provider" CHECK ("provider" IN ('bitwarden', '1password')),
  CONSTRAINT "password_sources_status" CHECK ("status" IN ('connected', 'error')),
  CONSTRAINT "password_sources_label_len" CHECK ("account_label" IS NULL OR length("account_label") <= 120),
  CONSTRAINT "password_sources_token_len" CHECK (length("token_ciphertext") <= 16384)
);--> statement-breakpoint
CREATE UNIQUE INDEX "password_sources_user_provider" ON "password_sources" ("user_id", "provider");--> statement-breakpoint
SELECT orchesh_secure_tables();
