/**
 * Prepare + check field sheet (B4.6, docs/01 §5, CONTRACT.md). Rows come from the verified skill's fieldmap and the
 * client's client_fields.valid. Rows never carry a value (R2); values leave one at a time through sheet/copy.
 */
import { and, clientFields, eq, inArray, loadVerifiedSkill, runs, tasks, type Tx } from "@orchesh/db";
import { zRunMode, type RunMode, type RunStatus } from "@orchesh/shared";
import { z } from "zod";

export const zRunId = z.uuid();

export interface SheetRow { bind: string; label: string; section: string; valid: boolean }
export interface RunSheet { mode: RunMode; clientId: string; status: RunStatus; fields: SheetRow[] }

/** The run (RLS: the device user's only) and its sheet, or null when the run is not found. Throws if the skill fails verification. */
export async function loadRunSheet(tx: Tx, userId: string, runId: string): Promise<RunSheet | null> {
  const [run] = await tx.select({ userId: runs.userId, skillId: runs.skillId, mode: runs.mode, status: runs.status, clientId: tasks.clientId })
    .from(runs).innerJoin(tasks, eq(tasks.id, runs.taskId)).where(eq(runs.id, runId));
  if (!run || run.userId !== userId) return null;
  const base = { mode: run.mode, clientId: run.clientId, status: run.status };
  if (run.mode === zRunMode.enum.autofill) return { ...base, fields: [] };

  const { recipe, fieldmap } = await loadVerifiedSkill(tx, run.skillId);
  const binds = Object.keys(fieldmap).slice(0, 500); // the extension's sheet schema caps rows at 500
  const valid = new Set(binds.length === 0 ? [] : (await tx.select({ field: clientFields.field }).from(clientFields)
    .where(and(eq(clientFields.clientId, run.clientId), inArray(clientFields.field, binds), eq(clientFields.valid, true))))
    .map((r) => r.field));
  // Section = the recipe page where the field is typed; the fieldmap itself has no section.
  const page = new Map<string, string>();
  for (const s of recipe.steps) if (s.bind && !page.has(s.bind)) page.set(s.bind, s.page);
  return {
    ...base,
    fields: binds.map((bind) => ({
      bind,
      label: fieldmap[bind]!.label.trim() || bind,
      section: (page.get(bind) ?? "").slice(0, 200),
      valid: valid.has(bind),
    })),
  };
}
