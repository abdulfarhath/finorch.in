-- M3 D1: working memory of a chat's task (one row per chat). A message in the same chat is a turn of its task, or a
-- follow-up on the same site, instead of a new order. goal = the order as the user gave it, after the PII scan
-- ("(not kept)" when it looked like PII). Never a session value (R2). RLS (owner_only on user_id) via orchesh_secure_tables().
CREATE TYPE "task_state_status" AS ENUM ('open', 'done');--> statement-breakpoint
CREATE TABLE "chat_task_state" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "chat_id" uuid NOT NULL REFERENCES "chats"("id"),
  "run_id" uuid REFERENCES "runs"("id"),
  "goal" text NOT NULL,
  "site" text,
  "tab_id" integer,
  "summary" text,
  "status" "task_state_status" DEFAULT 'open' NOT NULL,
  CONSTRAINT "chat_task_state_chat_id_unique" UNIQUE ("chat_id")
);--> statement-breakpoint
SELECT orchesh_secure_tables();
