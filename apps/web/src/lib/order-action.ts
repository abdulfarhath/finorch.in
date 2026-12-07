/**
 * D-rev28: the order action of a run (ROUTE_ACTIONS word in runs.loop_state.orderAction, jsonb; no migration). Every
 * start stores it; words for a live run are compared with it (handle.ts forRun, chat/actions.ts sameTask).
 */
import { and, desc, eq, runs, skills, sql, type Tx } from "@orchesh/db";
import { ROUTE_ACTIONS } from "./route-skill-check";

/** D-rev28: store the order action on a run (loop_state.orderAction, jsonb; no migration). */
export async function setOrderAction(tx: Tx, runId: string, action: string | null | undefined) {
  if (!action || !(ROUTE_ACTIONS as readonly string[]).includes(action)) return;
  await tx.update(runs).set({ loopState: sql`coalesce(${runs.loopState}, '{}'::jsonb) || ${JSON.stringify({ orderAction: action })}::jsonb` }).where(eq(runs.id, runId));
}

/**
 * D-rev28: the action a replay of this skill does: the source run's ([run again]), else the newest run of the skill
 * (its learning run or an earlier replay) that has one. A skill does one task, so its runs share the action.
 */
export async function skillOrderAction(tx: Tx, subagentId: string, sourceRunId?: string): Promise<string | null> {
  const ofRun = async (id: string) => ((await tx.select({ ls: runs.loopState }).from(runs).where(eq(runs.id, id)).limit(1))[0]?.ls as { orderAction?: string } | null)?.orderAction ?? null;
  const own = sourceRunId ? await ofRun(sourceRunId) : null;
  if (own) return own;
  const [r] = await tx.select({ a: sql<string | null>`${runs.loopState}->>'orderAction'` }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(and(eq(skills.subagentId, subagentId), sql`${runs.loopState} ? 'orderAction'`)).orderBy(desc(runs.createdAt)).limit(1);
  return r?.a ?? null;
}
