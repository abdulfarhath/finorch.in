-- Panel feature 2 (owner spec, 15 Dec 2026): 👍 / 👎 on an agent message of the chat, one per user and message. A 👎
-- posts one short question (ask_id = that message); the user's next answer is the note (their own words; the app refuses
-- personal data or a secret before it is kept). For team review and evals: who wrote the message (author: ai / code /
-- router), the chat's agent, the run and the step it is about. A reaction is never an approval: no run reads this table.
-- RLS: owner_only on user_id via orchesh_secure_tables() (0001), like run_feedback (0010).
-- Rollback (by hand): DROP TABLE "message_feedback".
CREATE TABLE "message_feedback" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "message_id" uuid NOT NULL REFERENCES "messages"("id") ON DELETE CASCADE,
  "author" text NOT NULL,
  "agent_id" uuid REFERENCES "agents"("id") ON DELETE SET NULL,
  "run_id" uuid REFERENCES "runs"("id") ON DELETE SET NULL,
  "step_id" text,
  "vote" "feedback_vote" NOT NULL,
  "ask_id" uuid REFERENCES "messages"("id") ON DELETE SET NULL,
  "note" text,
  "noted_at" timestamp with time zone,
  CONSTRAINT "message_feedback_user_id_message_id_unique" UNIQUE ("user_id", "message_id"),
  CONSTRAINT "message_feedback_author" CHECK ("author" IN ('ai', 'code', 'router')),
  CONSTRAINT "message_feedback_note" CHECK ("note" IS NULL OR ("vote" = 'down' AND char_length("note") BETWEEN 1 AND 500)),
  CONSTRAINT "message_feedback_step_id" CHECK ("step_id" IS NULL OR char_length("step_id") BETWEEN 1 AND 64)
);--> statement-breakpoint
CREATE INDEX "message_feedback_chat_id_idx" ON "message_feedback" ("chat_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
