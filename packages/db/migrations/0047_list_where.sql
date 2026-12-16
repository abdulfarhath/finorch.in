-- D-startcard5 (SHORTCUTS 416 closed): a list's row runs go where the list's first row run went.
-- list_runs."where": the place of the list's first row run ('local' = the user's own Chrome, 'server' = the FINORCH live
--   browser); NULL until that run is made. Every later row run of the list is made there (no card per row).
-- RLS: list_runs is owned already (owner_only, 0031); orchesh_secure_tables() is run again as every migration does.
-- Rollback (by hand): ALTER TABLE list_runs DROP CONSTRAINT list_runs_where, DROP COLUMN "where".
ALTER TABLE "list_runs" ADD COLUMN "where" text;--> statement-breakpoint
ALTER TABLE "list_runs" ADD CONSTRAINT "list_runs_where" CHECK ("where" IS NULL OR "where" IN ('local', 'server'));--> statement-breakpoint
SELECT orchesh_secure_tables();
