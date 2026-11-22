/** Run page data (server only). */
import { and, auditLog, desc, eq, runDetail, skills, sql, subagents, type Tx } from "@orchesh/db";
import { zRunStatus } from "@orchesh/shared";

/** Run page: run + steps + gates (runDetail), its soldier and skill version and the latest pause reason (A-45). */
export async function runPage(tx: Tx, runId: string) {
  const { run, steps, gates } = await runDetail(tx, runId);
  const [ctx] = run.skillId
    ? await tx.select({ subagentName: subagents.name, skillVersion: skills.version })
      .from(skills).innerJoin(subagents, eq(subagents.id, skills.subagentId))
      .where(eq(skills.id, run.skillId))
    : [];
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
  return { run, steps, gates, ctx: ctx ?? { subagentName: run.goal ?? "Training", skillVersion: null }, pauseReason };
}
