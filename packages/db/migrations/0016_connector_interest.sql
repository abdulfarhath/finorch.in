-- D-156 connectors (owner, 6 Dec 2026): "notify me" on a connector that does not work yet. One row per user and
-- connector id (an id of packages/shared/src/connectors.ts, checked by the app and by the CHECK below). No values,
-- no PII. RLS (owner_only on user_id) via orchesh_secure_tables().
CREATE TABLE "connector_interest" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "connector" text NOT NULL,
  CONSTRAINT "connector_interest_id_format" CHECK ("connector" ~ '^[a-z0-9-]{2,40}$')
);--> statement-breakpoint
CREATE UNIQUE INDEX "connector_interest_user_connector" ON "connector_interest" ("user_id", "connector");--> statement-breakpoint
SELECT orchesh_secure_tables();
