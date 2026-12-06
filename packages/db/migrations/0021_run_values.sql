-- CORE2-1 (SPEC-5 §5.1, D-core2-10): order-scoped values. The task inputs of a run live with that run (run_values);
-- long-lived values of the user live in their profile (profile_values). session_values is kept, read only for old
-- runs; no row is deleted. Ciphertext stays in pii_vault (R2): a profile value's vault row moves to the user's one
-- profile work session (title 'profile', never expires), so pii_vault's columns do not change. RLS (owner_only on
-- user_id) via orchesh_secure_tables().
-- Number: 0021 after the other chat's 0019_needs_repair and 0020_runs_per_chat (journal idx is the position; final
-- only after those land, the orchestrator renumbers at merge if needed).
CREATE TABLE "run_values" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "label" text NOT NULL,
  "vault_token" uuid REFERENCES "pii_vault"("token"),
  "source" text NOT NULL,
  "valid" boolean DEFAULT false NOT NULL,
  "text_hash" text,
  "bind_hash" text,
  CONSTRAINT "run_values_run_id_name_unique" UNIQUE ("run_id", "name"),
  CONSTRAINT "run_values_name_check" CHECK ("name" ~ '^session\.[a-z][a-z0-9_]{0,59}$' AND "name" NOT IN ('session.run_id', 'session.today')),
  CONSTRAINT "run_values_source_check" CHECK ("source" IN ('order', 'you', 'ai_ask', 'connector', 'upload', 'default', 'copied')),
  CONSTRAINT "run_values_given_check" CHECK (("vault_token" IS NULL) = ("text_hash" IS NULL) AND ("text_hash" IS NULL) = ("bind_hash" IS NULL)),
  CONSTRAINT "run_values_label_len" CHECK (length("label") <= 120)
);--> statement-breakpoint
CREATE INDEX "run_values_user_idx" ON "run_values" ("user_id");--> statement-breakpoint
CREATE TABLE "profile_values" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "name" text NOT NULL,
  "label" text NOT NULL,
  "vault_token" uuid NOT NULL REFERENCES "pii_vault"("token"),
  "source" text NOT NULL,
  "valid" boolean DEFAULT false NOT NULL,
  "text_hash" text NOT NULL,
  "bind_hash" text NOT NULL,
  CONSTRAINT "profile_values_user_id_name_unique" UNIQUE ("user_id", "name"),
  CONSTRAINT "profile_values_name_check" CHECK ("name" ~ '^profile\.[a-z][a-z0-9_]{0,59}$' AND "name" NOT IN ('profile.run_id', 'profile.today')),
  CONSTRAINT "profile_values_source_check" CHECK ("source" IN ('you', 'upload', 'connector')),
  CONSTRAINT "profile_values_label_len" CHECK (length("label") <= 120)
);--> statement-breakpoint
-- The profile list (D-core2-10): a value the USER gave (typed, answered on an ask, or read from a file) that is not
-- free text for one task (TASK_ONLY_WORDS of lib/sessions.ts) and is not a value an order gave. Newest row per name.
-- Review fix (CORE2-1): a bind hash is salted with its work session's bind_salt and cannot be taken again in SQL (no
-- plaintext here), so only values of the sessions that share the newest candidate session's salt move; the profile
-- session takes that salt. A value of an older session with another salt stays history (the user is asked again);
-- a moved hash under a different salt would match nothing (bind match, R2 prefix masks).
CREATE TEMP TABLE "core2_profile_cand" AS
  SELECT sv."user_id", sv."name", sv."label", sv."vault_token",
    CASE WHEN sv."source"::text = 'upload' THEN 'upload' ELSE 'you' END AS "source", sv."valid", sv."text_hash", sv."bind_hash",
    sv."updated_at", ws."bind_salt", ws."created_at" AS "session_at"
  FROM "session_values" sv JOIN "work_sessions" ws ON ws."id" = sv."session_id"
  WHERE sv."text_hash" <> 'asked'
    AND sv."source"::text IN ('you', 'upload', 'ai_ask')
    AND sv."label" NOT LIKE '% (from your order)'
    AND substr(sv."name", 9) !~ '(^|_)(search|query|keyword|keywords|term|terms|message|messages|msg|text|texts|note|notes|comment|comments|contact|contacts|recipient|recipients|to|subject|body|chat|chats|reply)(_|$)';--> statement-breakpoint
CREATE TEMP TABLE "core2_profile_move" AS
  SELECT DISTINCT ON (c."user_id", c."name") c.*
  FROM "core2_profile_cand" c
  JOIN (SELECT DISTINCT ON ("user_id") "user_id", "bind_salt" FROM "core2_profile_cand" ORDER BY "user_id", "session_at" DESC) s
    ON s."user_id" = c."user_id" AND s."bind_salt" = c."bind_salt"
  ORDER BY c."user_id", c."name", c."updated_at" DESC;--> statement-breakpoint
INSERT INTO "work_sessions" ("id", "user_id", "title", "bind_salt", "delete_after")
  SELECT DISTINCT ON ("user_id") gen_random_uuid(), "user_id", 'profile', "bind_salt", 'infinity'::timestamptz
  FROM "core2_profile_move" ORDER BY "user_id", "session_at" DESC;--> statement-breakpoint
INSERT INTO "profile_values" ("id", "user_id", "name", "label", "vault_token", "source", "valid", "text_hash", "bind_hash", "updated_at")
  SELECT gen_random_uuid(), "user_id", 'profile.' || substr("name", 9), left("label", 120), "vault_token", "source", "valid", "text_hash", "bind_hash", "updated_at"
  FROM "core2_profile_move";--> statement-breakpoint
UPDATE "pii_vault" v SET "session_id" = p."id"
  FROM "profile_values" pv JOIN "work_sessions" p ON p."user_id" = pv."user_id" AND p."title" = 'profile'
  WHERE v."token" = pv."vault_token";--> statement-breakpoint
DROP TABLE "core2_profile_move";--> statement-breakpoint
DROP TABLE "core2_profile_cand";--> statement-breakpoint
SELECT orchesh_secure_tables();
