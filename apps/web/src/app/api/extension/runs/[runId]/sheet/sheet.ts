/**
 * Prepare + check field sheet (B4.6, docs/01 §5, CONTRACT.md). Rows come from the verified skill's fieldmap and the
 * run's values (CORE2-1: its own, then the profile's) `valid`. Rows never carry a value (R2); values leave one at a time through sheet/copy.
 */
import { eq, loadVerifiedSkill, runs, type Tx } from "@orchesh/db";
import { zRunMode, type RunMode, type RunStatus } from "@orchesh/shared";
import { z } from "zod";
import { inactiveSteps } from "@/lib/engine/swapin";
import { runFieldMeta } from "@/lib/session-values";

export const zRunId = z.uuid();

/** `role` and `pages` (recipe page signatures where this run types the field) let the panel tick the right field: many labels (PAN, Email, First Name) belong to several binds. */
interface SheetRow { bind: string; label: string; role: string; pages: string[]; section: string; valid: boolean }
interface RunSheet { mode: RunMode; sessionId: string | null; status: RunStatus; fields: SheetRow[] }

/** The run (RLS: the device user's only) and its sheet, or null when the run is not found. Throws if the skill fails verification. */
export async function loadRunSheet(tx: Tx, userId: string, runId: string): Promise<RunSheet | null> {
  const [run] = await tx.select({ userId: runs.userId, sessionId: runs.sessionId, skillId: runs.skillId, mode: runs.mode, status: runs.status })
    .from(runs).where(eq(runs.id, runId));
  if (!run || run.userId !== userId) return null;
  const sessionId = run.sessionId;
  const base = { mode: run.mode, sessionId, status: run.status };
  if (run.mode !== zRunMode.enum.prepare || !run.skillId) return { ...base, fields: [] };

  const { recipe, fieldmap } = await loadVerifiedSkill(tx, run.skillId);
  // Only fields this run types: a bind used only by steps of a branch that is off (`when`) gets no row.
  const off = await inactiveSteps(tx, runId, recipe); // CORE2-1: the run's own values decide its branches
  const used = new Set(recipe.steps.filter((s) => s.value && !off.has(s.id)).map((s) => s.value!));
  const stepped = new Set(recipe.steps.map((s) => s.value));
  const binds = Object.keys(fieldmap).filter((b) => used.has(b) || !stepped.has(b)).slice(0, 500); // the extension's sheet schema caps rows at 500
  const meta = await runFieldMeta(tx, runId);
  const valid = new Set(binds.filter((b) => meta.get(b)?.valid));
  // Section = the recipe page where the field is first typed, shown as "Page 1", "Page 2", ... in recipe order
  // (the fieldmap has no section and a recipe page has no name, only a signature hash, which is not for people).
  // shortcut: sheet sections are numbered, not named — upgrade: keep a page title per recipe page at Teach time
  const order = new Map<string, number>();
  const pageNo = new Map<string, number>();
  const pages = new Map<string, number>();
  const pagesOf = new Map<string, Set<string>>();
  recipe.steps.forEach((s, n) => {
    if (s.value && !off.has(s.id)) pagesOf.set(s.value, (pagesOf.get(s.value) ?? new Set()).add(s.page));
    if (!s.value || order.has(s.value)) return;
    order.set(s.value, n);
    if (!pages.has(s.page)) pages.set(s.page, pages.size + 1);
    pageNo.set(s.value, pages.get(s.page)!);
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
