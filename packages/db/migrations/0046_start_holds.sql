-- D-startcard2 (SHORTCUTS 413 closed): the start the chat-start card holds ("How should I do this?") lives in the database,
-- not in the web process's memory, so a restart or a second web process keeps it.
-- start_holds: at most one per chat (a newer card replaces it). `message_id` = the card the press must come from; `start` =
-- what the press needs to start the task again (the chat's own start input: ids, the order's words, flags; never a value,
-- R2); `plan` = the brain's checklist for the run (words only). 30 min from `held_at` (`expires_at`); taken once by one
-- UPDATE that sets `taken_at` (a second press, an older card or a lapsed hold takes nothing). A start that is refused rolls
-- back with its transaction, so the hold stays for another press.
-- RLS: owned (user_id), secured by orchesh_secure_tables() (owner_only, 0001). It goes with its chat and its card.
-- Rollback (by hand): DROP TABLE start_holds.
CREATE TABLE "start_holds" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id") ON DELETE CASCADE,
  "message_id" uuid NOT NULL REFERENCES "messages"("id") ON DELETE CASCADE,
  "start" jsonb NOT NULL,
  "plan" jsonb,
  "held_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "taken_at" timestamp with time zone,
  CONSTRAINT "start_holds_chat_id_unique" UNIQUE ("chat_id"),
  CONSTRAINT "start_holds_expiry" CHECK ("expires_at" > "held_at")
);--> statement-breakpoint
CREATE INDEX "start_holds_user_idx" ON "start_holds" ("user_id", "expires_at");--> statement-breakpoint
SELECT orchesh_secure_tables();
