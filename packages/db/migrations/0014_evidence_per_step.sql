-- M13.1 (SPEC-3 §6): evidence rows can name a step. evidence.step_id (nullable text) exists since 0000_init; RLS and
-- retention (evidence_tax, the table default) stay as they are. New: at most one screenshot per (run, step), the
-- per-step thumbnail slot (apps/web/src/lib/evidence.ts evidenceSlotFree). The run-level screenshot and receipt keep
-- step_id null or name a step that has no other screenshot, so existing rows (one screenshot per run) all fit.
-- No new table, so no orchesh_secure_tables() call.
CREATE UNIQUE INDEX IF NOT EXISTS "evidence_one_screenshot_per_step" ON "evidence" USING btree ("run_id","step_id") WHERE "evidence"."kind" = 'screenshot' and "evidence"."step_id" is not null;
