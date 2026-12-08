-- FIND (lane/find, owner decision 8 Dec): find the saved skill when the order's words differ from the skill's name.
-- NUMBER: 0024 (lane/learn adds 0023). Journal idx 23 here; the merge renumbers idx only if 0023 lands first.
-- 1. order_phrasings: the user's own past orders, each as a TEMPLATE (every value replaced by its name:
--    "msg {contact} {message}"). Never a value (code verifies before it writes; lib/skills/find/template.ts).
--    One skill per template per user (the last pick wins). `fit` = how the order sat next to the skill: an
--    'extends' phrasing never answers without the model (it may ask for more than the skill does).
-- 2. skills.description / desc_examples / described_at: one line and five ways to ask, written at save by one AI call
--    from labels only. Not part of the signed bytes (R8 signs id, version and content hash only).
-- 3. subagents.merged_into: the skill this one was merged into (its versions are retired, never deleted).
-- Rollback (by hand): DROP TABLE order_phrasings; ALTER TABLE skills DROP COLUMN description, DROP COLUMN desc_examples,
-- DROP COLUMN described_at; ALTER TABLE subagents DROP COLUMN merged_into.
CREATE TABLE "order_phrasings" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "subagent_id" uuid NOT NULL REFERENCES "subagents"("id"),
  "template" text NOT NULL,
  "fit" text DEFAULT 'same' NOT NULL,
  "uses" integer DEFAULT 1 NOT NULL,
  "last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "order_phrasings_user_id_template_unique" UNIQUE ("user_id", "template"),
  CONSTRAINT "order_phrasings_fit_check" CHECK ("fit" IN ('same', 'extends')),
  CONSTRAINT "order_phrasings_template_len" CHECK (length("template") BETWEEN 3 AND 200)
);--> statement-breakpoint
CREATE INDEX "order_phrasings_subagent_idx" ON "order_phrasings" ("subagent_id");--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "desc_examples" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "skills" ADD COLUMN "described_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subagents" ADD COLUMN "merged_into" uuid REFERENCES "subagents"("id");--> statement-breakpoint
SELECT orchesh_secure_tables();
