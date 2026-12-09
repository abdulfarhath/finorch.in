-- Feature #7 (D-ext1, lane/extract, 8 Dec 2026): extract_files holds the CSV / XLSX a run's extract step wrote.
-- "bytes" is the envelope ciphertext of the file (packages/vault, AAD = the row id; "data_key_id" says which key
-- wrapped it), never the file in clear (R9). Names and counts only otherwise. Deleted with its run (cascade) or at
-- "delete_after" (90 days, like work_sessions). RLS on user_id via orchesh_secure_tables().
-- Number 0032: the numbers 0024..0031 belong to other lanes (the journal "when" follows the +100000000 step).
-- Rollback (by hand): DROP TABLE extract_files;
CREATE TABLE "extract_files" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid NOT NULL REFERENCES "runs"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "mime" text NOT NULL,
  "size" integer NOT NULL,
  "rows" integer NOT NULL,
  "problems" integer NOT NULL,
  "bytes" bytea NOT NULL,
  "data_key_id" text NOT NULL,
  "delete_after" timestamp with time zone DEFAULT now() + interval '90 days' NOT NULL,
  CONSTRAINT "extract_files_len" CHECK (length("name") <= 200 AND length("mime") <= 100),
  CONSTRAINT "extract_files_counts" CHECK ("size" >= 0 AND "rows" >= 0 AND "problems" >= 0)
);--> statement-breakpoint
CREATE INDEX "extract_files_run_idx" ON "extract_files" ("run_id");--> statement-breakpoint
CREATE INDEX "extract_files_user_idx" ON "extract_files" ("user_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
