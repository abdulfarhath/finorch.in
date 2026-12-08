-- Feature #8 (lane/downloads, 8 Dec 2026): files and downloads for CA/CS portal work. Migration 0030 (the number the
-- owner gave this lane; 0024-0029 are left to other lanes, drizzle orders by the journal, not by the number).
-- stored_files: one row per file a run downloaded (GSTR-2B, challan, acknowledgement PDF) or the owner picked/attached.
--   Per user (RLS on user_id, orchesh_secure_tables) and per client (client_ref: the owner's own label, nullable).
--   Linked to its run and step; name, size, mime, type and sha256; the bytes sit in the BlobStore under s3_key
--   (local disk in dev, S3 later). slot = the file slot a saved skill names (file.<snake>), so a replay finds the file.
--   Delete is soft (deleted_at); the retention job removes the blob and the row after expires_at or 30 days after a
--   soft delete. The AI never sees the bytes (R2): only code reads s3_key.
-- Rollback (by hand): DROP TABLE stored_files;
CREATE TABLE "stored_files" (
  "id" uuid PRIMARY KEY NOT NULL,
  "org_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id"),
  "run_id" uuid REFERENCES "runs"("id") ON DELETE SET NULL,
  "step_id" text,
  "client_ref" text,
  "slot" text,
  "source" text NOT NULL,
  "name" text NOT NULL,
  "size" bigint NOT NULL,
  "mime" text NOT NULL,
  "type" text NOT NULL,
  "sha256" text NOT NULL,
  "s3_key" text NOT NULL,
  "evidence_id" uuid REFERENCES "evidence"("id") ON DELETE SET NULL,
  "expires_at" timestamp with time zone DEFAULT (now() + interval '365 days') NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "stored_files_source" CHECK ("source" IN ('download', 'upload', 'picked')),
  CONSTRAINT "stored_files_slot" CHECK ("slot" IS NULL OR "slot" ~ '^file\.[a-z0-9_]{1,60}$'),
  CONSTRAINT "stored_files_sha" CHECK ("sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "stored_files_len" CHECK (length("name") BETWEEN 1 AND 200 AND length("mime") <= 100 AND length("type") <= 10
    AND ("client_ref" IS NULL OR length("client_ref") BETWEEN 1 AND 80) AND ("step_id" IS NULL OR length("step_id") <= 100)),
  CONSTRAINT "stored_files_size" CHECK ("size" >= 0)
);--> statement-breakpoint
CREATE INDEX "stored_files_user_idx" ON "stored_files" ("user_id", "created_at");--> statement-breakpoint
CREATE INDEX "stored_files_run_idx" ON "stored_files" ("run_id");--> statement-breakpoint
CREATE INDEX "stored_files_slot_idx" ON "stored_files" ("user_id", "slot", "created_at") WHERE "deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "stored_files_evidence_idx" ON "stored_files" ("evidence_id");--> statement-breakpoint
SELECT orchesh_secure_tables();
