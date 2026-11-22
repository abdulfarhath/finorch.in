/**
 * Run state machine (docs/02 §2–4, docs/06 §1). Code owns control flow (R4); Postgres enforces the
 * legal status moves with the `runs_status_check` trigger (migration 0004), which holds the same table
 * as RUN_TRANSITIONS below — change both together.
 * Every function runs inside the caller's transaction (withUser → RLS), so a failed step rolls back whole.
 */
import { and, asc, desc, eq, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { zRunStatus, zTaskStatus, type HandoverKind, type RunStatus, type TaskStatus } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { clients, gateEvents, runSteps, runs, skills, subagents, tasks } from "./schema.ts";

const S = zRunStatus.enum;
const T = zTaskStatus.enum;

/** Legal run status moves. Same pairs as orchesh_run_status_check() in migration 0004. */
export const RUN_TRANSITIONS: Record<RunStatus, readonly RunStatus[]> = {
  [S.queued]: [S.running, S.waiting_human, S.paused, S.failed, S.stopped],
  [S.running]: [S.waiting_human, S.paused, S.ready_to_submit, S.done, S.failed, S.stopped],
  [S.waiting_human]: [S.running, S.paused, S.failed, S.stopped],
  [S.paused]: [S.running, S.waiting_human, S.failed, S.stopped],
  [S.ready_to_submit]: [S.running, S.waiting_human, S.paused, S.done, S.failed, S.stopped],
  [S.done]: [],
  [S.failed]: [],
  [S.stopped]: [],
};

export const TERMINAL_RUN_STATUSES: readonly RunStatus[] = [S.done, S.failed, S.stopped];
export const isTerminal = (s: RunStatus) => TERMINAL_RUN_STATUSES.includes(s);

/** Task status shown in the queue, derived from its latest run's status. */
const TASK_STATUS: Record<RunStatus, TaskStatus> = {
  [S.queued]: T.running,
  [S.running]: T.running,
  [S.waiting_human]: T.needs_you,
  [S.paused]: T.needs_you,
  [S.ready_to_submit]: T.needs_you,
  [S.done]: T.done,
  [S.failed]: T.blocked,
  [S.stopped]: T.todo, // the user stopped it; the task can be started again
};

/** Expected refusals. Routes map `not_found` → 404 and `conflict` → 409. */
export class RunError extends Error {
  constructor(readonly code: "not_found" | "conflict", message: string) {
    super(message);
  }
}

/**
 * Start of the pause reason (run.pause audit detail) when the run cannot go on without a skill fix (A-76): the run
 * page shows the way out (Stop, or teach the sub-agent again). Resume only checks the page again.
 */
export const PAUSE_REPAIR = "Skill needs repair";

// ── Tasks ──────────────────────────────────────────────────────────────────

export async function createTask(
  tx: Tx,
  t: { userId: string; clientId: string; subagentId: string; dueAt?: Date | null },
) {
  // FK checks ignore RLS, so look both rows up under RLS first: no task on another user's client.
  const [c] = await tx.select({ id: clients.id }).from(clients).where(eq(clients.id, t.clientId));
  if (!c) throw new RunError("not_found", "Client not found.");
  const [s] = await tx.select({ id: subagents.id }).from(subagents).where(eq(subagents.id, t.subagentId));
  if (!s) throw new RunError("not_found", "Sub-agent not found.");
  const [row] = await tx.insert(tasks).values({ ...t, dueAt: t.dueAt ?? null }).returning();
  return row!;
}

// ── Runs ───────────────────────────────────────────────────────────────────

/**
 * Starts a run for a task (R7): one client (the task's), one skill version — the sub-agent's latest
 * approved and signed version — and that version's autonomy level. The caller checks consent first.
 */
export async function createRun(tx: Tx, { taskId }: { taskId: string }) {
  // Row lock: two starts of the same task serialise here (the partial unique index is the backstop).
  const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId)).for("update");
  if (!task) throw new RunError("not_found", "Task not found.");
  const [active] = await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.taskId, taskId), notInArray(runs.status, [...TERMINAL_RUN_STATUSES]))).limit(1);
  if (active) throw new RunError("conflict", "This task already has a run in progress.");
  const [skill] = await tx.select({ id: skills.id, autonomyLevel: skills.autonomyLevel }).from(skills)
    .where(and(
      eq(skills.subagentId, task.subagentId),
      eq(skills.status, "approved"),
      isNotNull(skills.approvedAt),
      isNotNull(skills.kmsSignature),
    ))
    .orderBy(desc(skills.version)).limit(1);
  if (!skill) throw new RunError("conflict", "This sub-agent has no approved, signed skill version yet.");
  const [run] = await tx.insert(runs).values({
    userId: task.userId, taskId, skillId: skill.id, autonomyLevel: skill.autonomyLevel,
  }).returning();
  await tx.update(tasks).set({ status: TASK_STATUS[run!.status] }).where(eq(tasks.id, taskId));
  return run!;
}

const lockRun = async (tx: Tx, runId: string) => {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).for("update");
  if (!run) throw new RunError("not_found", "Run not found.");
  return run;
};

/**
 * Moves a run to `to` and keeps its task status in sync. Same status → no-op (idempotent retries).
 * Illegal move → RunError("conflict"); the DB trigger refuses it too.
 */
export async function transition(tx: Tx, runId: string, to: RunStatus) {
  const run = await lockRun(tx, runId);
  if (run.status === to) return run;
  if (!RUN_TRANSITIONS[run.status].includes(to)) {
    throw new RunError("conflict", `A ${run.status} run cannot move to ${to}.`);
  }
  const now = new Date();
  if (isTerminal(to)) await closeOpenGates(tx, runId, now);
  const [row] = await tx.update(runs).set({
    status: to,
    startedAt: to === S.running && !run.startedAt ? now : undefined,
    endedAt: isTerminal(to) ? now : undefined,
  }).where(eq(runs.id, runId)).returning();
  await tx.update(tasks).set({ status: TASK_STATUS[to] }).where(eq(tasks.id, run.taskId));
  return row!;
}

// ── Steps ──────────────────────────────────────────────────────────────────

export type StepRecord = Pick<typeof runSteps.$inferInsert,
  "pageSig" | "tier" | "method" | "ok" | "failureClass" | "ms" | "aiTurns" | "position">;

/** Logs one recipe step. Idempotent on (run_id, step_id): a retry overwrites the same row. */
export async function recordStep(tx: Tx, runId: string, stepId: string, s: StepRecord) {
  const [run] = await tx.select({ userId: runs.userId }).from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  const [row] = await tx.insert(runSteps).values({ ...s, userId: run.userId, runId, stepId })
    .onConflictDoUpdate({ target: [runSteps.runId, runSteps.stepId], set: { ...s, updatedAt: new Date() } })
    .returning();
  return row!;
}

/** Marks `stepId` as the last confirmed step (its expect passed). Resume starts after it. */
export async function confirmStep(tx: Tx, runId: string, stepId: string) {
  const [step] = await tx.select({ ok: runSteps.ok }).from(runSteps)
    .where(and(eq(runSteps.runId, runId), eq(runSteps.stepId, stepId)));
  if (!step?.ok) throw new RunError("conflict", "Only a logged, passed step can be confirmed.");
  await tx.update(runs).set({ confirmedStepId: stepId }).where(eq(runs.id, runId));
}

/** Where a reconnecting extension / restarted loop picks up: the step after `confirmedStepId`. */
export async function resumePoint(tx: Tx, runId: string) {
  const [run] = await tx.select({
    status: runs.status, mode: runs.mode, skillId: runs.skillId, autonomyLevel: runs.autonomyLevel,
    confirmedStepId: runs.confirmedStepId,
  }).from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  const [gate] = await tx.select({ kind: gateEvents.kind, stepId: gateEvents.stepId }).from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
  return { ...run, openGate: gate ?? null };
}

// ── Gates (R1: a human does every gate) ────────────────────────────────────

/** Closes the run's open gate and adds its open time to runs.active_human_s. Returns true if one was open. */
async function closeOpenGates(tx: Tx, runId: string, now: Date): Promise<boolean> {
  const closed = await tx.update(gateEvents).set({ closedAt: now })
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)))
    .returning({ openedAt: gateEvents.openedAt });
  const secs = closed.reduce((n, g) => n + Math.max(0, Math.round((now.getTime() - g.openedAt.getTime()) / 1000)), 0);
  if (secs > 0) await tx.update(runs).set({ activeHumanS: sql`${runs.activeHumanS} + ${secs}` }).where(eq(runs.id, runId));
  return closed.length > 0;
}

/**
 * Opens a human gate and moves the run to waiting_human (a paused run stays paused).
 * Idempotent: the same kind already open → that row. A different open kind is closed first (one open gate per run).
 */
export async function openGate(tx: Tx, runId: string, g: { kind: HandoverKind; stepId?: string | null }) {
  const run = await lockRun(tx, runId);
  if (isTerminal(run.status)) throw new RunError("conflict", `The run is ${run.status}.`);
  const [open] = await tx.select().from(gateEvents)
    .where(and(eq(gateEvents.runId, runId), isNull(gateEvents.closedAt)));
  if (open?.kind === g.kind) return open;
  if (open) await closeOpenGates(tx, runId, new Date());
  const [row] = await tx.insert(gateEvents)
    .values({ userId: run.userId, runId, kind: g.kind, stepId: g.stepId ?? null }).returning();
  if (run.status !== S.paused) await transition(tx, runId, S.waiting_human);
  return row!;
}

/** The human pressed Continue: close the gate; a waiting_human run goes back to running. Idempotent. */
export async function closeGate(tx: Tx, runId: string) {
  const run = await lockRun(tx, runId);
  await closeOpenGates(tx, runId, new Date());
  return run.status === S.waiting_human ? transition(tx, runId, S.running) : run;
}

/** Run + steps + gates for the run page. */
export async function runDetail(tx: Tx, runId: string) {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!run) throw new RunError("not_found", "Run not found.");
  // Recipe order: steps written in one transaction share created_at. Rows from before migration 0007 have no position.
  const steps = await tx.select().from(runSteps).where(eq(runSteps.runId, runId))
    .orderBy(sql`${runSteps.position} asc nulls last`, asc(runSteps.createdAt));
  const gates = await tx.select().from(gateEvents).where(eq(gateEvents.runId, runId)).orderBy(asc(gateEvents.openedAt));
  return { run, steps, gates };
}
