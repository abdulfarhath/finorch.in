-- L1 + L2 (8 Dec 2026): learn from every run.
-- skill_vectors: the meaning vector of each saved skill version (labels only: name, sites, step labels), computed in
--   our server (no external API), so an order such as "msg chinnu" finds "Chat message sending" (lib/skills/similar.ts).
-- site_step_memory: per site and per step, which element worked, how many tries, how long the page was waited for,
--   what a heal changed. Labels only, never a value (R2/R3). Replay and heal read it first (lib/skills/step-memory.ts).
-- Both: RLS on user_id (orchesh_secure_tables). Rollback (by hand): DROP TABLE site_step_memory; DROP TABLE skill_vectors;
CREATE TABLE "skill_vectors" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "skill_id" uuid NOT NULL REFERENCES "skills"("id") ON DELETE CASCADE,
  "subagent_id" uuid NOT NULL REFERENCES "subagents"("id") ON DELETE CASCADE,
  "method" text NOT NULL,
  "doc_hash" text NOT NULL,
  "vec" jsonb NOT NULL,
  CONSTRAINT "skill_vectors_skill_id_unique" UNIQUE ("skill_id")
);--> statement-breakpoint
CREATE INDEX "skill_vectors_user_idx" ON "skill_vectors" ("user_id");--> statement-breakpoint
CREATE TABLE "site_step_memory" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "site" text NOT NULL,
  "step_key" text NOT NULL,
  "role" text NOT NULL,
  "label" text NOT NULL,
  "page_sig" text,
  "score" real DEFAULT 0 NOT NULL,
  "ok_runs" integer DEFAULT 0 NOT NULL,
  "fails" integer DEFAULT 0 NOT NULL,
  "tries" integer DEFAULT 1 NOT NULL,
  "wait_ms" integer DEFAULT 0 NOT NULL,
  "healed_from" text,
  "last_ok_at" timestamp with time zone,
  "last_fail_at" timestamp with time zone,
  CONSTRAINT "site_step_memory_unique" UNIQUE ("user_id", "site", "step_key", "role", "label"),
  CONSTRAINT "site_step_memory_len" CHECK (length("site") <= 253 AND length("step_key") <= 200 AND length("role") <= 40 AND length("label") <= 120 AND (healed_from IS NULL OR length("healed_from") <= 120)),
  CONSTRAINT "site_step_memory_wait" CHECK ("wait_ms" BETWEEN 0 AND 10000)
);--> statement-breakpoint
CREATE INDEX "site_step_memory_user_idx" ON "site_step_memory" ("user_id", "site");--> statement-breakpoint
SELECT orchesh_secure_tables();
