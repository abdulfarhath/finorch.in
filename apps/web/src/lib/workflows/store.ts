/**
 * #5 WORKFLOWS (D-wf1): the store the editor, the run page, the API and the chat use (types.ts WorkflowStore). All
 * under withUser (RLS): another user's workflow is simply not found. A save makes a new signed version (R8,
 * packages/db workflows.ts) and keeps `next_due_at` in step with the cron line read in Asia/Kolkata.
 */
import {
  and, audit, desc, eq, inArray, liveWorkflowVersion, saveWorkflowVersion, subagents, workflowRuns, workflowVersions, workflows, type Tx,
} from "@orchesh/db";
import { zWorkflowDefinition, zWorkflowSave, type WorkflowDefinition, type WorkflowRunStatus, type WorkflowSave } from "@orchesh/shared";
import { checkCron, nextDue } from "./cron";
import { startWorkflowRun, stopWorkflowRun, WorkflowError } from "./engine";
import { forgetAnswers, type TargetKind } from "./targets";
import type { WorkflowDetail, WorkflowListItem, WorkflowRunView, WorkflowStore } from "./types";

const nowFn = { now: () => new Date() };
/** Tests replace the clock the schedule is computed from. */
export const setStoreClock = (f: (() => Date) | null) => void (nowFn.now = f ?? (() => new Date()));

/** Checks a save: the shape (zod), the schedule, and that every skill it names is the owner's own. Names and ids only. */
async function checkedSave(tx: Tx, raw: unknown): Promise<{ save: WorkflowSave; next: Date | null }> {
  const p = zWorkflowSave.safeParse(raw);
  if (!p.success) throw new WorkflowError("bad_value", (p.error.issues[0]?.message ?? "This workflow is not valid.").slice(0, 200));
  const save = p.data;
  let next: Date | null = null;
  if (save.schedule) {
    const c = checkCron(save.schedule);
    if (!c.ok) throw new WorkflowError("bad_value", c.error);
    next = nextDue(save.schedule, nowFn.now());
  }
  const ids = [...new Set(save.definition.blocks.flatMap((b) => (b.kind === "skill" || b.kind === "loop" ? [b.subagentId] : [])))];
  if (ids.length) {
    const own = new Set((await tx.select({ id: subagents.id }).from(subagents).where(inArray(subagents.id, ids))).map((r) => r.id)); // RLS: the caller's own
    if (ids.some((i) => !own.has(i))) throw new WorkflowError("bad_value", "A block names a skill that is not yours.");
  }
  return { save, next };
}

/** The kinds ("email", "http") whose send targets differ between two definitions (a block's recipients, or its URL). */
export function sendTargetsChanged(a: WorkflowDefinition | null, b: WorkflowDefinition): TargetKind[] {
  const key = (d: WorkflowDefinition | null, kind: TargetKind) =>
    JSON.stringify((d?.blocks ?? []).flatMap((x) => (x.kind === "email" && kind === "email" ? [[x.id, x.to]] : x.kind === "http" && kind === "http" ? [[x.id, x.url]] : [])));
  return (["email", "http"] as const).filter((k) => key(a, k) !== key(b, k));
}

async function ownWorkflow(tx: Tx, userId: string, id: string) {
  const [w] = await tx.select().from(workflows).where(eq(workflows.id, id)).limit(1);
  if (!w || w.userId !== userId || w.archived) throw new WorkflowError("not_found", "Workflow not found.");
  return w;
}

async function view(tx: Tx, run: typeof workflowRuns.$inferSelect): Promise<WorkflowRunView> {
  const [v] = await tx.select({ version: workflowVersions.version, definition: workflowVersions.definition }).from(workflowVersions).where(eq(workflowVersions.id, run.versionId)).limit(1);
  const [w] = await tx.select({ name: workflows.name }).from(workflows).where(eq(workflows.id, run.workflowId)).limit(1);
  const def = zWorkflowDefinition.safeParse(v?.definition);
  const blocks = def.success ? def.data.blocks : [];
  return {
    id: run.id, workflowId: run.workflowId, workflowName: w?.name ?? "", version: v?.version ?? 0, trigger: run.trigger, status: run.status,
    createdAt: run.createdAt, endedAt: run.endedAt,
    blocks: run.blocks.map((s, i) => {
      const b = blocks.find((x) => x.id === s.id) ?? blocks[i];
      return { ...s, label: b?.label ?? "", kind: b?.kind ?? "skill", onFail: b?.onFail ?? "stop" };
    }),
  };
}

export const workflowStore: WorkflowStore = {
  async list(tx) {
    const rows = await tx.select().from(workflows).where(eq(workflows.archived, false)).orderBy(desc(workflows.updatedAt));
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const versions = await tx.select().from(workflowVersions).where(and(inArray(workflowVersions.workflowId, ids), eq(workflowVersions.status, "approved")));
    const runRows = await tx.select().from(workflowRuns).where(inArray(workflowRuns.workflowId, ids)).orderBy(desc(workflowRuns.createdAt));
    return rows.map((r): WorkflowListItem => {
      const v = versions.filter((x) => x.workflowId === r.id).sort((a, b) => b.version - a.version)[0];
      const last = runRows.find((x) => x.workflowId === r.id);
      return {
        id: r.id, name: r.name, schedule: r.schedule, nextDueAt: r.nextDueAt, version: v?.version ?? null, blocks: v?.definition.blocks.length ?? 0,
        lastRun: last ? { id: last.id, status: last.status as WorkflowRunStatus, createdAt: last.createdAt } : null,
      };
    });
  },

  async get(tx, id) {
    const [w] = await tx.select().from(workflows).where(eq(workflows.id, id)).limit(1);
    if (!w || w.archived) return null;
    const live = await liveWorkflowVersion(tx, id);
    const all = await tx.select({ version: workflowVersions.version, createdAt: workflowVersions.createdAt, status: workflowVersions.status })
      .from(workflowVersions).where(eq(workflowVersions.workflowId, id)).orderBy(desc(workflowVersions.version));
    const def = live ? zWorkflowDefinition.safeParse(live.definition) : null;
    if (!live || !def?.success) return null;
    const out: WorkflowDetail = { id: w.id, name: w.name, schedule: w.schedule, nextDueAt: w.nextDueAt, version: live.version, definition: def.data as WorkflowDefinition, versions: all };
    return out;
  },

  async create(tx, userId, raw) {
    const { save, next } = await checkedSave(tx, raw);
    const [w] = await tx.insert(workflows).values({ userId, name: save.name, schedule: save.schedule, nextDueAt: next }).returning({ id: workflows.id });
    const v = await saveWorkflowVersion(tx, { workflowId: w!.id, userId, definition: save.definition });
    await audit(tx, { userId, actor: "user", action: "workflow.create", target: w!.id, detail: `v${v.version}` });
    return { workflowId: w!.id, version: v.version };
  },

  async update(tx, userId, workflowId, raw) {
    await ownWorkflow(tx, userId, workflowId);
    const { save, next } = await checkedSave(tx, raw);
    const before = await liveWorkflowVersion(tx, workflowId);
    await tx.update(workflows).set({ name: save.name, schedule: save.schedule, nextDueAt: next, updatedAt: new Date() }).where(eq(workflows.id, workflowId));
    const v = await saveWorkflowVersion(tx, { workflowId, userId, definition: save.definition });
    // L2: a "No" is remembered per workflow; a new version that changes a block's recipients / URL is a new question, so the
    // old denials of that kind are cleared and the owner is asked again. (`forgetAnswers` is also the "forget answers" call.)
    const changed = sendTargetsChanged(before?.definition ?? null, save.definition);
    if (changed.length) await forgetAnswers(tx, userId, workflowId, { verdict: "deny", kinds: changed });
    await audit(tx, { userId, actor: "user", action: "workflow.update", target: workflowId, detail: `v${v.version}` });
    return { version: v.version };
  },

  async archive(tx, userId, workflowId) {
    await ownWorkflow(tx, userId, workflowId);
    await tx.update(workflows).set({ archived: true, nextDueAt: null, updatedAt: new Date() }).where(eq(workflows.id, workflowId));
    // LOW-6: a removed workflow sends nothing more: every run that has not ended is stopped (and its skill runs with it).
    const open = await tx.select({ id: workflowRuns.id }).from(workflowRuns)
      .where(and(eq(workflowRuns.workflowId, workflowId), eq(workflowRuns.userId, userId), inArray(workflowRuns.status, ["running", "waiting_owner"])));
    for (const r of open) await stopWorkflowRun(tx, userId, r.id);
    await audit(tx, { userId, actor: "user", action: "workflow.archive", target: workflowId });
  },

  start: (tx, userId, workflowId, o) => startWorkflowRun(tx, userId, workflowId, o),
  stop: (tx, userId, workflowRunId) => stopWorkflowRun(tx, userId, workflowRunId),

  async run(tx, id) {
    const [r] = await tx.select().from(workflowRuns).where(eq(workflowRuns.id, id)).limit(1);
    return r ? view(tx, r) : null;
  },

  async runs(tx, workflowId, limit = 20) {
    const rows = await tx.select().from(workflowRuns).where(eq(workflowRuns.workflowId, workflowId)).orderBy(desc(workflowRuns.createdAt)).limit(Math.min(Math.max(limit, 1), 100));
    return Promise.all(rows.map((r) => view(tx, r)));
  },
};
