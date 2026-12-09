"use server";

/**
 * #5 WORKFLOWS (D-wf1): the editor's and the run page's actions. Each one is zod-checked, then goes through
 * `workflowStore` under `withRequestUser` (RLS on user_id: another user's workflow is simply not found). A save is the
 * owner's approval of a new signed state (R8, done by the store). Start values typed in "Run now" go to the store and
 * nowhere else; they are never logged or sent back.
 */
import { z } from "zod";
import { WORKFLOW_UI_TERMS as T, zValueRef, zWorkflowSave, type WorkflowBlock } from "@orchesh/shared";
import { revalidate as revalidatePath } from "@/lib/revalidate";
import { withRequestUser } from "@/lib/session";
import { groupIssues, type DraftErrors } from "@/lib/workflows/editor-model";
import { runToJson, type RunJson } from "@/lib/workflows/run-json";
import { workflowStore } from "@/lib/workflows/store";

export type SaveResult = { id?: string; version?: number; error?: string; errors?: DraftErrors };
export type SimpleResult = { error?: string; id?: string };

const zId = z.uuid();

/** A store error to one plain line. The store throws for a missing row, a bad cron or a failed check; none has a value in it. */
function plainError(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (/not ?found/i.test(m)) return T.notFound;
  return m && m.length < 200 ? m : "That did not work. Try again.";
}

/** Save: creates the workflow (no `id`) or adds a new checked state (`id`). */
export async function saveWorkflow(input: unknown): Promise<SaveResult> {
  const p = z.object({ id: zId.optional(), save: z.unknown() }).safeParse(input);
  if (!p.success) return { error: "That is not a valid workflow." };
  const s = zWorkflowSave.safeParse(p.data.save);
  if (!s.success) {
    const blocks = (p.data.save as { definition?: { blocks?: unknown } } | null)?.definition?.blocks;
    return { errors: groupIssues(Array.isArray(blocks) ? (blocks as WorkflowBlock[]) : [], s.error.issues) };
  }
  try {
    const { id: wid } = p.data;
    const r = await withRequestUser(async (tx, user) => {
      if (wid) return { id: wid, ...(await workflowStore.update(tx, user.id, wid, s.data)) };
      const c = await workflowStore.create(tx, user.id, s.data);
      return { id: c.workflowId, version: c.version };
    });
    revalidatePath("/workflows");
    return { id: r.id, version: r.version };
  } catch (e) {
    return { error: plainError(e) };
  }
}

/** Run now: starts a run of the live state. `values` = the start values the owner typed, by name. */
export async function runWorkflowNow(input: unknown): Promise<SimpleResult> {
  const p = z.object({ id: zId, values: z.record(zValueRef, z.string().max(500)).optional() }).safeParse(input);
  if (!p.success) return { error: "That is not a valid request." };
  try {
    const r = await withRequestUser((tx, user) => workflowStore.start(tx, user.id, p.data.id, { trigger: "manual", values: p.data.values }));
    revalidatePath("/workflows");
    return { id: r.workflowRunId };
  } catch (e) {
    return { error: plainError(e) };
  }
}

export async function stopWorkflowRun(input: unknown): Promise<SimpleResult> {
  const p = z.object({ runId: zId }).safeParse(input);
  if (!p.success) return { error: "That is not a valid request." };
  try {
    await withRequestUser((tx, user) => workflowStore.stop(tx, user.id, p.data.runId));
    revalidatePath(`/workflows/runs/${p.data.runId}`);
    return {};
  } catch (e) {
    return { error: plainError(e) };
  }
}

export async function archiveWorkflow(input: unknown): Promise<SimpleResult> {
  const p = z.object({ id: zId }).safeParse(input);
  if (!p.success) return { error: "That is not a valid request." };
  try {
    await withRequestUser((tx, user) => workflowStore.archive(tx, user.id, p.data.id));
    revalidatePath("/workflows");
    return {};
  } catch (e) {
    return { error: plainError(e) };
  }
}

/** The run page's poll: the run as JSON, or null when it is not the user's. */
export async function pollWorkflowRun(input: unknown): Promise<RunJson | null> {
  const p = z.object({ runId: zId }).safeParse(input);
  if (!p.success) return null;
  const v = await withRequestUser((tx) => workflowStore.run(tx, p.data.runId));
  return v ? runToJson(v) : null;
}
