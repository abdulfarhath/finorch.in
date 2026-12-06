-- CORE2-1b (D-core2-1b1..4): values belong to the order, not the profile.
-- 1. work_sessions.kind: the profile work session is marked by kind, not by its title (a title is the user's words; an
--    order "profile" made a session titled 'profile'). One per user (partial unique index), so two first uses at once
--    cannot make two (profileSession: insert ... on conflict do nothing, then read).
-- 2. chat_values: task inputs given in a chat with no run open (the brain's ask, a file attached in the order box) wait
--    for the chat's NEXT run; its start moves them into run_values (lib/start-values.ts). Never the profile (V-5).
-- 3. orchesh_is_profile_fact(name): the profile-fact rule, same as isProfileFactName in packages/shared/src/value-names.ts
--    (the bench compares both on the same names). A name not on it belongs to an order.
-- 4. Data fix of 0021: 0021 moved every old answer whose name had no task word into the profile (`session.song_name`
--    from "play husn song" became `profile.song_name` and filled every later order). Each moved profile value (it still
--    shares its vault row with the session_values history row it came from) whose name is not a profile fact goes back
--    to history: its vault row returns to that row's session, the profile row goes. No session value is deleted; a
--    value the user saved later (its own vault row) stays.
-- Rollback (by hand): DROP TABLE chat_values; DROP INDEX work_sessions_one_profile; ALTER TABLE work_sessions DROP
-- COLUMN kind; DROP FUNCTION orchesh_is_profile_fact. Step 4 is not undone (the values stay history, asked again).
ALTER TABLE "work_sessions" ADD COLUMN "kind" text DEFAULT 'work' NOT NULL;--> statement-breakpoint
ALTER TABLE "work_sessions" ADD CONSTRAINT "work_sessions_kind_check" CHECK ("kind" IN ('work', 'profile'));--> statement-breakpoint
-- The profile session 0021 and profileSession() made: title 'profile', never expires (0021: infinity; code: 9999-12-31).
-- The oldest per user, as profileSession() read it. A user's own session titled 'profile' expires and stays 'work'.
UPDATE "work_sessions" w SET "kind" = 'profile'
  FROM (SELECT DISTINCT ON ("user_id") "id" FROM "work_sessions"
        WHERE "title" = 'profile' AND "delete_after" > now() + interval '50 years'
        ORDER BY "user_id", "created_at") p
  WHERE w."id" = p."id";--> statement-breakpoint
CREATE UNIQUE INDEX "work_sessions_one_profile" ON "work_sessions" ("user_id") WHERE kind = 'profile';--> statement-breakpoint
CREATE TABLE "chat_values" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "work_sessions"("id"),
  "name" text NOT NULL,
  "label" text NOT NULL,
  "vault_token" uuid NOT NULL REFERENCES "pii_vault"("token"),
  "source" text NOT NULL,
  "valid" boolean DEFAULT false NOT NULL,
  "text_hash" text NOT NULL,
  "bind_hash" text NOT NULL,
  CONSTRAINT "chat_values_chat_id_name_unique" UNIQUE ("chat_id", "name"),
  CONSTRAINT "chat_values_name_check" CHECK ("name" ~ '^session\.[a-z][a-z0-9_]{0,59}$' AND "name" NOT IN ('session.run_id', 'session.today')),
  CONSTRAINT "chat_values_source_check" CHECK ("source" IN ('you', 'ai_ask', 'upload')),
  CONSTRAINT "chat_values_label_len" CHECK (length("label") <= 120)
);--> statement-breakpoint
CREATE INDEX "chat_values_user_idx" ON "chat_values" ("user_id");--> statement-breakpoint
CREATE OR REPLACE FUNCTION orchesh_is_profile_fact(n text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $fn$
  SELECT n ~ '^(session|profile)\.' AND k ~ '^[a-z][a-z0-9_]*$'
    AND k !~ '(^|_)(search|query|keyword|keywords|term|terms|message|messages|msg|text|texts|note|notes|comment|comments|contact|contacts|recipient|recipients|to|subject|body|chat|chats|reply)(_|$)'
    AND (k IN ('name', 'city', 'state', 'district', 'nationality', 'occupation')
      OR k ~ '(^|_)address(_|$)'
      OR k ~ '(^|_)(pan|gstin|tan|cin|din|aadhaar|email|mobile|phone|ifsc|pin|pincode|dob|first_name|last_name|middle_name|full_name|legal_name|trade_name|company_name|business_name|firm_name|father_name|father_first_name|mother_name|date_of_birth|birth_date|gender|designation|user_name|username|login_id|account_number|bank_name|incorporation_date|commencement_date)$')
  FROM (SELECT regexp_replace(regexp_replace(n, '^(session|profile)\.', ''), '(_[0-9]+)+$', '') AS k) x
$fn$;--> statement-breakpoint
UPDATE "pii_vault" v SET "session_id" = sv."session_id"
  FROM "profile_values" pv JOIN "session_values" sv ON sv."vault_token" = pv."vault_token"
  WHERE v."token" = pv."vault_token" AND NOT orchesh_is_profile_fact(pv."name");--> statement-breakpoint
DELETE FROM "profile_values" pv USING "session_values" sv
  WHERE sv."vault_token" = pv."vault_token" AND NOT orchesh_is_profile_fact(pv."name");--> statement-breakpoint
SELECT orchesh_secure_tables();
