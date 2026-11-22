/**
 * Right panel + top bar counts (B7.8, docs/09 §1–2): Needs you · Running · Recent. No reminders (F-10).
 * Facts come from the database (R13). loadPanel takes the tx from withRequestUser, so every read is under RLS.
 * Times are formatted on the server (IST), so the client renders the same text (no hydration drift).
 */
import { z } from "zod";
import {
  and, asc, desc, eq, gateEvents, inArray, isNotNull, isNull, runSteps, runs, skills, sql, subagents, type Tx,
} from "@orchesh/db";
import { zHandoverKind, zRunStatus } from "@orchesh/shared";

const S = zRunStatus.enum;
const NEEDS_YOU = [S.waiting_human, S.paused, S.ready_to_submit];
const ACTIVE = [S.queued, S.running];
const RECENT_LIMIT = 10;

const zRow = z.strictObject({
  runId: z.uuid(),
  status: zRunStatus,
  /** The soldier's name; a training run (no soldier yet) shows its order. */
  subagentName: z.string(),
  at: z.iso.datetime(),
  atText: z.string(),
});

export const zPanel = z.strictObject({
  /** Open gate kind (null when the run waits without one, e.g. paused). `at` = gate opened, else last status change. */
  needsYou: z.array(zRow.extend({ gate: zHandoverKind.nullable() })),
  /** `stepId` = the last step the run recorded; `at` = started, else created. */
  running: z.array(zRow.extend({ stepId: z.string().nullable() })),
  /** `at` = ended. */
  recent: z.array(zRow),
});
export type Panel = z.infer<typeof zPanel>;

const fmt = (d: Date) =>
  d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const stamp = (d: Date) => ({ at: d.toISOString(), atText: fmt(d) });

export async function loadPanel(tx: Tx): Promise<Panel> {
  const ctx = { subagentName: sql<string>`coalesce(${subagents.name}, ${runs.goal}, 'Training')` };

  // Active runs are bounded (one active run per work session, FX1.2), so these two lists are not capped.
  const waiting = await tx.select({
    runId: runs.id, status: runs.status, updatedAt: runs.updatedAt, gate: gateEvents.kind, openedAt: gateEvents.openedAt, ...ctx,
  })
    .from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .leftJoin(gateEvents, and(eq(gateEvents.runId, runs.id), isNull(gateEvents.closedAt)))
    .where(inArray(runs.status, NEEDS_YOU))
    .orderBy(asc(sql`coalesce(${gateEvents.openedAt}, ${runs.updatedAt})`));

  const active = await tx.select({
    runId: runs.id, status: runs.status, startedAt: runs.startedAt, createdAt: runs.createdAt, ...ctx,
    stepId: sql<string | null>`(select ${runSteps.stepId} from ${runSteps} where ${runSteps.runId} = ${runs.id} order by ${runSteps.updatedAt} desc limit 1)`,
  })
    .from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(inArray(runs.status, ACTIVE))
    .orderBy(asc(runs.createdAt));

  const ended = await tx.select({ runId: runs.id, status: runs.status, endedAt: runs.endedAt, ...ctx })
    .from(runs)
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(isNotNull(runs.endedAt))
    .orderBy(desc(runs.endedAt))
    .limit(RECENT_LIMIT);

  return {
    needsYou: waiting.map((r) => ({
      runId: r.runId, status: r.status, subagentName: r.subagentName, gate: r.gate,
      ...stamp(r.openedAt ?? r.updatedAt),
    })),
    running: active.map((r) => ({
      runId: r.runId, status: r.status, subagentName: r.subagentName, stepId: r.stepId,
      ...stamp(r.startedAt ?? r.createdAt),
    })),
    recent: ended.map((r) => ({
      runId: r.runId, status: r.status, subagentName: r.subagentName, ...stamp(r.endedAt!),
    })),
  };
}
