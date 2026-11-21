/**
 * In-app reminders (A-12): open run deadlines for the right panel (B7.8 renders them). Facts come from the
 * database (R13). The daily reminder job (B9.1) uses dueReminders / markReminded in @orchesh/db.
 */
import { and, asc, clients, deadlines, eq, gt, runs, subagents, tasks, type DeadlineKind, type Tx } from "@orchesh/db";

const DAY_MS = 86_400_000;
/** Overdue deadlines stay in the panel this long. */
const SHOW_OVERDUE_DAYS = 7;
const MAX_REMINDERS = 20;

export const DEADLINE_LABEL: Record<DeadlineKind, string> = { gsk_15d: "GSK visit" };

export interface Reminder {
  id: string;
  runId: string;
  kind: string;
  label: string;
  clientName: string;
  subagentName: string;
  dueAt: Date;
  /** Whole days until due (ceil); 0 = due today, negative = overdue. */
  daysLeft: number;
}

/** The signed-in user's deadlines (any run status: the GSK visit comes after submit), soonest first (tx from withRequestUser, RLS). */
export async function listReminders(tx: Tx, now = new Date()): Promise<Reminder[]> {
  const rows = await tx.select({
    id: deadlines.id, runId: deadlines.runId, kind: deadlines.kind, dueAt: deadlines.dueAt,
    clientName: clients.displayName, subagentName: subagents.name,
  })
    .from(deadlines)
    .innerJoin(runs, eq(runs.id, deadlines.runId))
    .innerJoin(tasks, eq(tasks.id, runs.taskId))
    .innerJoin(clients, eq(clients.id, tasks.clientId))
    .innerJoin(subagents, eq(subagents.id, tasks.subagentId))
    .where(and(gt(deadlines.dueAt, new Date(now.getTime() - SHOW_OVERDUE_DAYS * DAY_MS))))
    .orderBy(asc(deadlines.dueAt))
    .limit(MAX_REMINDERS);
  return rows.map((r) => ({
    ...r,
    label: DEADLINE_LABEL[r.kind as DeadlineKind] ?? r.kind,
    daysLeft: Math.ceil((r.dueAt.getTime() - now.getTime()) / DAY_MS),
  }));
}
