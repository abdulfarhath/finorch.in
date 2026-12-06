-- CORE2-5 (SPEC-5 §5.4, amendment A1): a new run status `needs_repair` = a replay could not do a step after its
-- self-heal (the page changed). "waiting for you" stays `waiting_human`; a user pause or a parked side task stays
-- `paused`. Alone in its file: Postgres does not allow a new enum value to be USED in the transaction that adds it,
-- and drizzle runs all pending migrations in one transaction. Nothing below (0021) uses the value as a literal at
-- migration time: the trigger function compares text inside plpgsql (read at run time).
-- No new table, so RLS is unchanged.
ALTER TYPE "public"."run_status" ADD VALUE IF NOT EXISTS 'needs_repair';
