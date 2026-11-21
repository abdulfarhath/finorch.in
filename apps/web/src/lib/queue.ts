/**
 * Queue, task and run page reads (B7.3, docs/09 §3). Facts come from the database (R13).
 * Every function takes the tx from withRequestUser, so reads run under RLS as the signed-in user.
 */
import {
  agents, and, asc, auditLog, clients, desc, eq, inArray, isNotNull, isTerminal, runDetail, runs, skills, sql,
  subagents, tasks, type Tx,
} from "@orchesh/db";
import { zRunStatus, zTaskStatus, type Autonomy, type RunStatus, type TaskStatus } from "@orchesh/shared";

const DAY_MS = 86_400_000;
const T = zTaskStatus.enum;

const fmtDate = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export interface QueueRow {
  id: string;
  status: TaskStatus;
  clientName: string;
  subagentName: string;
  /** Formatted on the server (no hydration drift). */
  due: string | null;
  /** Whole days until due (ceil); 0 = today, negative = overdue. */
  daysLeft: number | null;
  lastRun: { id: string; status: RunStatus } | null;
  /** The last run's level, else the sub-agent's latest approved skill's level. */
  autonomy: Autonomy | null;
  /** Why Start run is not offered; null = it can start. */
  startBlock: string | null;
}

/** The user's tasks, soonest due first (no due date last), with each task's latest run. */
export async function listQueue(tx: Tx, now = new Date()): Promise<QueueRow[]> {
  // shortcut: no paging, all tasks in one read (same as GET /api/tasks) — upgrade: cursor on due_at/created_at.
  const rows = await tx.select({
    id: tasks.id, status: tasks.status, dueAt: tasks.dueAt,
    clientName: clients.displayName, subagentId: tasks.subagentId, subagentName: subagents.name,
  })
    .from(tasks)
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .orderBy(asc(tasks.dueAt), desc(tasks.createdAt));
  if (rows.length === 0) return [];

  const lastRun = new Map<string, { id: string; status: RunStatus; autonomyLevel: Autonomy }>();
  const runRows = await tx.select({ taskId: runs.taskId, id: runs.id, status: runs.status, autonomyLevel: runs.autonomyLevel })
    .from(runs).where(inArray(runs.taskId, rows.map((r) => r.id))).orderBy(desc(runs.createdAt));
  for (const r of runRows) if (!lastRun.has(r.taskId)) lastRun.set(r.taskId, r);

  // Same filter as createRun: approved and signed (R7, R8).
  const skillLevel = new Map<string, Autonomy>();
  const skillRows = await tx.select({ subagentId: skills.subagentId, autonomyLevel: skills.autonomyLevel })
    .from(skills)
    .where(and(
      inArray(skills.subagentId, [...new Set(rows.map((r) => r.subagentId))]),
      eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature),
    ))
    .orderBy(desc(skills.version));
  for (const s of skillRows) if (!skillLevel.has(s.subagentId)) skillLevel.set(s.subagentId, s.autonomyLevel);

  return rows.map((t) => {
    const run = lastRun.get(t.id);
    const level = skillLevel.get(t.subagentId);
    const startBlock =
      run && !isTerminal(run.status) ? "A run is in progress."
      : t.status === T.done ? "This task is done."
      : !level ? "No approved skill version yet."
      : null;
    return {
      id: t.id, status: t.status, clientName: t.clientName, subagentName: t.subagentName,
      due: t.dueAt ? fmtDate(t.dueAt) : null,
      daysLeft: t.dueAt ? Math.ceil((t.dueAt.getTime() - now.getTime()) / DAY_MS) : null,
      lastRun: run ? { id: run.id, status: run.status } : null,
      autonomy: run?.autonomyLevel ?? level ?? null,
      startBlock,
    };
  });
}

/** Choices for the New task form. Names only, no profile values. */
export async function newTaskOptions(tx: Tx) {
  const clientOpts = await tx.select({ id: clients.id, name: clients.displayName }).from(clients)
    .where(eq(clients.restricted, false)).orderBy(asc(clients.displayName));
  const subagentOpts = await tx.select({ id: subagents.id, name: subagents.name, agentName: agents.name })
    .from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId)).orderBy(asc(agents.name), asc(subagents.name));
  return { clients: clientOpts, subagents: subagentOpts };
}

/** One task and its runs, newest first. Null when not found (or not the user's, RLS). */
export async function taskWithRuns(tx: Tx, taskId: string) {
  const [task] = await tx.select({
    id: tasks.id, status: tasks.status, dueAt: tasks.dueAt, clientName: clients.displayName, subagentName: subagents.name,
  })
    .from(tasks)
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .where(eq(tasks.id, taskId));
  if (!task) return null;
  const list = await tx.select({
    id: runs.id, status: runs.status, mode: runs.mode, autonomyLevel: runs.autonomyLevel,
    createdAt: runs.createdAt, endedAt: runs.endedAt, skillVersion: skills.version,
  })
    .from(runs).innerJoin(skills, eq(skills.id, runs.skillId))
    .where(eq(runs.taskId, taskId)).orderBy(desc(runs.createdAt));
  return { task, runs: list };
}

/** Run page: run + steps + gates (runDetail), its task context, skill version and the latest pause reason (A-45). */
export async function runPage(tx: Tx, runId: string) {
  const { run, steps, gates } = await runDetail(tx, runId);
  const [ctx] = await tx.select({
    clientName: clients.displayName, subagentName: subagents.name, skillVersion: skills.version,
  })
    .from(tasks)
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .innerJoin(skills, eq(skills.id, run.skillId))
    .where(eq(tasks.id, run.taskId));
  // audit() stores "<target> · <detail>" in target; run.pause rows have target = run id (runId is a validated uuid).
  const [pause] = run.status === zRunStatus.enum.paused
    ? await tx.select({ actor: auditLog.actor, target: auditLog.target }).from(auditLog)
      .where(and(eq(auditLog.action, "run.pause"), sql`${auditLog.target} like ${runId + "%"}`))
      .orderBy(desc(auditLog.seq)).limit(1)
    : [];
  const pauseReason = pause
    ? pause.actor === "user" ? "You paused it."
      : pause.actor === "extension" ? "Paused from the side panel."
      : pause.target?.slice(runId.length + 3) || "Paused by the run loop."
    : null;
  return { run, steps, gates, ctx: ctx!, pauseReason };
}
