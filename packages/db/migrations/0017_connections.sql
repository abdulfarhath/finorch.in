-- C1 connection core (D-conn1, 6 Dec 2026): apps a user links (OAuth tokens, a custom MCP server in C4) and the
-- connector "send" calls that wait for the user's Yes (D-cc2). Tokens are vault envelopes (aad = row id), never
-- plain text; the AI never sees them (R2). RLS (owner_only on user_id) via orchesh_secure_tables().
-- A value a connector reads goes to the session vault with source 'connector'.
ALTER TYPE "session_value_source" ADD VALUE IF NOT EXISTS 'connector';--> statement-breakpoint
CREATE TABLE "connections" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "provider" text NOT NULL,
  "status" text DEFAULT 'connected' NOT NULL,
  "scopes" text[] DEFAULT '{}'::text[] NOT NULL,
  "account_label" text,
  "token_ciphertext" text NOT NULL,
  "config" jsonb,
  "last_used_at" timestamp with time zone,
  CONSTRAINT "connections_provider_format" CHECK ("provider" ~ '^([a-z0-9-]{2,40}|mcp:[a-z0-9.-]{1,253}(:[0-9]{1,5})?)$'),
  CONSTRAINT "connections_status" CHECK ("status" IN ('connected', 'expired', 'revoked', 'error')),
  CONSTRAINT "connections_label_len" CHECK ("account_label" IS NULL OR length("account_label") <= 120)
);--> statement-breakpoint
CREATE UNIQUE INDEX "connections_user_provider" ON "connections" ("user_id", "provider");--> statement-breakpoint
CREATE TABLE "connector_calls" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id"),
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id") ON DELETE CASCADE,
  "run_id" uuid,
  "tool" text NOT NULL,
  "input" jsonb NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  CONSTRAINT "connector_calls_status" CHECK ("status" IN ('pending', 'running', 'done', 'declined', 'failed'))
);--> statement-breakpoint
CREATE INDEX "connector_calls_chat" ON "connector_calls" ("chat_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
