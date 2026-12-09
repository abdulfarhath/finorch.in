-- #5 / #14 (wf-fix2, MED-1): ONE card for one new recipient / URL of a workflow, however many runs wait on it. A run that
-- needs a target another run of the same workflow already asked about gets its own (run, block) ask row, with no card, pointing
-- at the asked row by `via_ask_id`; the owner's one Yes / No answers the asked row and every row linked to it.
-- Column on an existing table: RLS (user_id) is unchanged. If the asked row is deleted the link is cleared (SET NULL).
-- Rollback (by hand): ALTER TABLE "workflow_asks" DROP COLUMN "via_ask_id";
ALTER TABLE "workflow_asks" ADD COLUMN "via_ask_id" uuid REFERENCES "workflow_asks"("id") ON DELETE SET NULL;
