/**
 * Prepare + check field sheet (B4.6, docs/01 §5, CONTRACT.md). Rows come from the verified skill's fieldmap and the
 * client's client_fields.valid. Rows never carry a value (R2); values leave one at a time through sheet/copy.
 */
import { and, clientFields, eq, inArray, loadVerifiedSkill, runs, tasks, type Tx } from "@orchesh/db";
import { zRunMode, type RunMode, type RunStatus } from "@orchesh/shared";
import { z } from "zod";
import { inactiveSteps } from "@/lib/engine/swapin";

export const zRunId = z.uuid();

/** `role` and `pages` (recipe page signatures where this client's run types the field) let the panel tick the right field: many labels (PAN, Email, First Name) belong to several binds. */
export interface SheetRow { bind: string; label: string; role: string; pages: string[]; section: string; valid: boolean }
export interface RunSheet { mode: RunMode; clientId: string; status: RunStatus; fields: SheetRow[] }

/** The run (RLS: the device user's only) and its sheet, or null when the run is not found. Throws if the skill fails verification. */
export async function loadRunSheet(tx: Tx, userId: string, runId: string): Promise<RunSheet | null> {
  const [run] = await tx.select({ userId: runs.userId, skillId: runs.skillId, mode: runs.mode, status: runs.status, clientId: tasks.clientId })
    .from(runs).innerJoin(tasks, eq(tasks.id, runs.taskId)).where(eq(runs.id, runId));
  if (!run || run.userId !== userId) return null;
  const base = { mode: run.mode, clientId: run.clientId, status: run.status };
  if (run.mode === zRunMode.enum.autofill) return { ...base, fields: [] };

  const { recipe, fieldmap } = await loadVerifiedSkill(tx, run.skillId);
  // Only fields this client's run types: a bind used only by steps of a branch that is off (`when`) gets no row.
  const off = await inactiveSteps(tx, run.clientId, recipe);
  const used = new Set(recipe.steps.filter((s) => s.bind && !off.has(s.id)).map((s) => s.bind!));
  const stepped = new Set(recipe.steps.map((s) => s.bind));
  const binds = Object.keys(fieldmap).filter((b) => used.has(b) || !stepped.has(b)).slice(0, 500); // the extension's sheet schema caps rows at 500
  const valid = new Set(binds.length === 0 ? [] : (await tx.select({ field: clientFields.field }).from(clientFields)
    .where(and(eq(clientFields.clientId, run.clientId), inArray(clientFields.field, binds), eq(clientFields.valid, true))))
    .map((r) => r.field));
  // Section = the recipe page where the field is first typed, shown as "Page 1", "Page 2", ... in recipe order
  // (the fieldmap has no section and a recipe page has no name, only a signature hash, which is not for people).
  // shortcut: sheet sections are numbered, not named — upgrade: keep a page title per recipe page at Teach time
  const order = new Map<string, number>();
  const pageNo = new Map<string, number>();
  const pages = new Map<string, number>();
  const pagesOf = new Map<string, Set<string>>();
  recipe.steps.forEach((s, n) => {
    if (s.bind && !off.has(s.id)) pagesOf.set(s.bind, (pagesOf.get(s.bind) ?? new Set()).add(s.page));
    if (!s.bind || order.has(s.bind)) return;
    order.set(s.bind, n);
    if (!pages.has(s.page)) pages.set(s.page, pages.size + 1);
    pageNo.set(s.bind, pages.get(s.page)!);
  });
  const last = recipe.steps.length;
  return {
    ...base,
    fields: binds
      .sort((a, b) => (order.get(a) ?? last) - (order.get(b) ?? last))
      .map((bind) => ({
        bind,
        label: fieldmap[bind]!.label.trim() || bind,
        role: fieldmap[bind]!.role,
        pages: [...(pagesOf.get(bind) ?? [])].slice(0, 20),
        section: pageNo.has(bind) ? `Page ${pageNo.get(bind)}` : "",
        valid: valid.has(bind),
      })),
  };
}
