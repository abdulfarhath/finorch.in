/**
 * Right panel + top bar counts (B7.8, docs/09 §1–2): Needs you · Running · Recent, plus due reminders (A-12, A-44).
 * Facts come from the database (R13). loadPanel takes the tx from withRequestUser, so every read is under RLS.
 * Times are formatted on the server (IST), so the client renders the same text (no hydration drift).
 */
import { z } from "zod";
import {
  and, asc, clients, desc, eq, gateEvents, inArray, isNotNull, isNull, runSteps, runs, sql, subagents, tasks, type Tx,
} from "@orchesh/db";
import { zHandoverKind, zRunStatus } from "@orchesh/shared";
import { listReminders } from "./reminders";

const S = zRunStatus.enum;
const NEEDS_YOU = [S.waiting_human, S.paused, S.ready_to_submit];
const ACTIVE = [S.queued, S.running];
const RECENT_LIMIT = 10;
/** A-44: a reminder shows from 3 days before the due date (listReminders already drops old overdue ones). */
const REMIND_FROM_DAYS = 3;

const zRow = z.strictObject({
  runId: z.uuid(),
  status: zRunStatus,
  clientName: z.string(),
  subagentName: z.string(),
  at: z.iso.datetime(),
  atText: z.string(),
});

export const zPanel = z.strictObject({
  /** Open gate kind (null when the run waits without one, e.g. paused). `at` = gate opened, else last status change. */
  needsYou: z.array(zRow.extend({ gate: zHandoverKind.nullable() })),
  reminders: z.array(z.strictObject({
    id: z.uuid(), runId: z.uuid(), label: z.string(), clientName: z.string(), subagentName: z.string(),
    dueText: z.string(), daysLeft: z.number().int(),
  })),
  /** `stepId` = the last step the run recorded; `at` = started, else created. */
  running: z.array(zRow.extend({ stepId: z.string().nullable() })),
  /** `at` = ended. */
  recent: z.array(zRow),
});
export type Panel = z.infer<typeof zPanel>;

const fmt = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const fmtDay = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const stamp = (d: Date) => ({ at: d.toISOString(), atText: fmt(d) });

export async function loadPanel(tx: Tx, now = new Date()): Promise<Panel> {
  const ctx = { clientName: clients.displayName, subagentName: subagents.name };

  // Active runs are bounded by open tasks (one active run per task), so these two lists are not capped.
  const waiting = await tx.select({
    runId: runs.id, status: runs.status, updatedAt: runs.updatedAt, gate: gateEvents.kind, openedAt: gateEvents.openedAt, ...ctx,
  })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .leftJoin(gateEvents, and(eq(gateEvents.runId, runs.id), isNull(gateEvents.closedAt)))
    .where(inArray(runs.status, NEEDS_YOU))
    .orderBy(asc(sql`coalesce(${gateEvents.openedAt}, ${runs.updatedAt})`));

  const active = await tx.select({
    runId: runs.id, status: runs.status, startedAt: runs.startedAt, createdAt: runs.createdAt, ...ctx,
    stepId: sql<string | null>`(select ${runSteps.stepId} from ${runSteps} where ${runSteps.runId} = ${runs.id} order by ${runSteps.updatedAt} desc limit 1)`,
  })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .where(inArray(runs.status, ACTIVE))
    .orderBy(asc(runs.createdAt));

  const ended = await tx.select({ runId: runs.id, status: runs.status, endedAt: runs.endedAt, ...ctx })
    .from(runs)
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .where(isNotNull(runs.endedAt))
    .orderBy(desc(runs.endedAt))
    .limit(RECENT_LIMIT);

  const reminders = (await listReminders(tx, now)).filter((r) => r.daysLeft <= REMIND_FROM_DAYS);

  return {
    needsYou: waiting.map((r) => ({
      runId: r.runId, status: r.status, clientName: r.clientName, subagentName: r.subagentName, gate: r.gate,
      ...stamp(r.openedAt ?? r.updatedAt),
    })),
    reminders: reminders.map((r) => ({
      id: r.id, runId: r.runId, label: r.label, clientName: r.clientName, subagentName: r.subagentName,
      dueText: fmtDay(r.dueAt), daysLeft: r.daysLeft,
    })),
    running: active.map((r) => ({
      runId: r.runId, status: r.status, clientName: r.clientName, subagentName: r.subagentName, stepId: r.stepId,
      ...stamp(r.startedAt ?? r.createdAt),
    })),
    recent: ended.map((r) => ({
      runId: r.runId, status: r.status, clientName: r.clientName, subagentName: r.subagentName, ...stamp(r.endedAt!),
    })),
  };
}
