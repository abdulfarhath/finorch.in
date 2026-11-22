/**
 * Autonomy slider per skill (docs/01 §4, docs/06 §6, R16). Level order comes from LEGACY_ENUMS.autonomy.
 * Gates stay human at every level (R1): nothing here touches gates.
 * Changing autonomy or clean_run_count is an update on the skill row, never a new skill version (R8).
 *
 * clean_run_count = clean runs since the last level change (raise, lower or auto-down all reset it), so each
 * level is earned at the level below it. "10 clean runs, 0 repairs" (docs/01 §4) holds because any repair
 * auto-downs the skill and resets the count.
 *
 * Every function runs inside the caller's transaction (withUser → RLS) and locks the skill row first.
 */
import { and, eq, like, notInArray, sql } from "drizzle-orm";
import { LEGACY_ENUMS, zAutonomy, zRunMode, zRunStatus, zStepMethod, type Autonomy } from "@orchesh/shared";
import { audit } from "./audit.ts";
import type { Tx } from "./client.ts";
import { auditLog, gateEvents, runSteps, runs, skills } from "./schema.ts";
import type { SkillRow } from "./skills.ts";

const A = zAutonomy.enum;
const LEVELS = LEGACY_ENUMS.autonomy;
const rank = (l: Autonomy) => LEVELS.indexOf(l);

/** Clean runs needed at the level below before the user may raise to this level (docs/01 §4). */
export const UNLOCK_RUNS: Record<Autonomy, number> = {
  [A.suggest]: 0,
  [A.fill_pause_page]: 3,
  [A.fill_all_review]: 10,
};

export type AutoDownReason = "repair" | "new_page_signature" | "wrong_value"; // docs/01 §4

export class AutonomyError extends Error {
  constructor(readonly code: "not_found" | "conflict", message: string) {
    super(message);
  }
}

const lockSkill = async (tx: Tx, skillId: string) => {
  const [skill] = await tx.select().from(skills).where(eq(skills.id, skillId)).for("update");
  if (!skill) throw new AutonomyError("not_found", "skill not found");
  return skill;
};

// shortcut: per-run markers are found by LIKE on audit_log.target — upgrade: a run_id column on audit_log or skill_autonomy_events table
const auditedForRun = async (tx: Tx, userId: string, action: string, skillId: string, runId: string) => {
  const [hit] = await tx.select({ seq: auditLog.seq }).from(auditLog)
    .where(and(eq(auditLog.userId, userId), eq(auditLog.action, action), like(auditLog.target, `${skillId} · run ${runId}%`)))
    .limit(1);
  return !!hit;
};

/** Lower of the run's level and the skill's live level: a mid-run auto-down applies from the next step. */
export const effectiveAutonomy = (run: { autonomyLevel: Autonomy }, skill: { autonomyLevel: Autonomy }): Autonomy =>
  rank(run.autonomyLevel) <= rank(skill.autonomyLevel) ? run.autonomyLevel : skill.autonomyLevel;

/** The next level up, or null at the top. */
export const nextLevel = (l: Autonomy): Autonomy | null => LEVELS[rank(l) + 1] ?? null;

/** True when the skill has earned one level up. */
export const canRaise = (skill: Pick<SkillRow, "autonomyLevel" | "cleanRunCount">): boolean => {
  const next = nextLevel(skill.autonomyLevel);
  return next !== null && skill.cleanRunCount >= UNLOCK_RUNS[next];
};

/**
 * Counts one clean run. Call after the run reached `done`. Counts only when: the run belongs to this skill,
 * ran at the skill's current level, caused no auto-down (no repair, no new page signature), and — in autofill
 * above `suggest` — no step was taken over by the human except gate steps (`gateSteps` and steps with a gate row). Idempotent per run.
 * Returns the updated skill, or null when the run did not count.
 */
export async function recordCleanRun(
  tx: Tx,
  { skillId, runId, gateSteps = [] }: { skillId: string; runId: string; /** Step ids the skill marks as gates (R1: always human). */ gateSteps?: readonly string[] },
): Promise<SkillRow | null> {
  const skill = await lockSkill(tx, skillId);
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId));
  if (!run || run.skillId !== skillId || run.status !== zRunStatus.enum.done) return null;
  if (run.autonomyLevel !== skill.autonomyLevel) return null;
  if (await auditedForRun(tx, skill.userId, "skill.autonomy.down", skillId, runId)) return null;
  if (await auditedForRun(tx, skill.userId, "skill.autonomy.clean_run", skillId, runId)) return null;
  // In suggest level or prepare_check mode the human types every field by design: that is not a takeover.
  if (run.mode === zRunMode.enum.replay && run.autonomyLevel !== A.suggest) {
    const [takeover] = await tx.select({ id: runSteps.id }).from(runSteps)
      .where(and(
        eq(runSteps.runId, runId),
        eq(runSteps.method, zStepMethod.enum.human),
        // A gate step the human passed together with another one (login + captcha on one page) has no gate row of its own.
        ...(gateSteps.length ? [notInArray(runSteps.stepId, [...gateSteps])] : []),
        sql`${runSteps.stepId} not in (select ${gateEvents.stepId} from ${gateEvents} where ${gateEvents.runId} = ${runId} and ${gateEvents.stepId} is not null)`,
      ))
      .limit(1);
    if (takeover) return null;
  }
  const [updated] = await tx.update(skills).set({ cleanRunCount: sql`${skills.cleanRunCount} + 1` })
    .where(eq(skills.id, skillId)).returning();
  await audit(tx, { userId: skill.userId, actor: "system", action: "skill.autonomy.clean_run", target: skillId, detail: `run ${runId}` });
  return updated!;
}

/**
 * The user's raise action in the UI (B7.5). One level up only, and only when the unlock count is met.
 * Resets clean_run_count so the next level is earned at this one.
 */
export async function raiseAutonomy(tx: Tx, { skillId, userId, to }: { skillId: string; userId: string; to: Autonomy }): Promise<SkillRow> {
  const skill = await lockSkill(tx, skillId);
  if (skill.userId !== userId) throw new AutonomyError("not_found", "skill not found");
  if (nextLevel(skill.autonomyLevel) !== to) throw new AutonomyError("conflict", `can only raise one level from ${skill.autonomyLevel}`);
  if (!canRaise(skill)) throw new AutonomyError("conflict", `needs ${UNLOCK_RUNS[to]} clean runs, has ${skill.cleanRunCount}`);
  const [updated] = await tx.update(skills).set({ autonomyLevel: to, cleanRunCount: 0 }).where(eq(skills.id, skillId)).returning();
  await audit(tx, { userId, actor: "user", action: "skill.autonomy.raise", target: skillId, detail: `${skill.autonomyLevel} to ${to}` });
  return updated!;
}

/** The user's lower action in the UI (docs/01 §4: the user can always move it down). Any lower level. */
export async function lowerAutonomy(tx: Tx, { skillId, userId, to }: { skillId: string; userId: string; to: Autonomy }): Promise<SkillRow> {
  const skill = await lockSkill(tx, skillId);
  if (skill.userId !== userId) throw new AutonomyError("not_found", "skill not found");
  if (rank(to) >= rank(skill.autonomyLevel)) throw new AutonomyError("conflict", `${to} is not below ${skill.autonomyLevel}`);
  const [updated] = await tx.update(skills).set({ autonomyLevel: to, cleanRunCount: 0 }).where(eq(skills.id, skillId)).returning();
  await audit(tx, { userId, actor: "user", action: "skill.autonomy.lower", target: skillId, detail: `${skill.autonomyLevel} to ${to}` });
  return updated!;
}

/**
 * R16: a repair or a new page signature drops the skill exactly one level (never below the lowest) and resets
 * clean_run_count. With `runId`, at most one drop per run: a second call for the same run does nothing
 * (checked against the `skill.autonomy.down` audit row, whose target starts `<skillId> · run <runId>`).
 * Returns the skill row after the call.
 */
export async function autoDown(
  tx: Tx,
  { skillId, reason, runId }: { skillId: string; reason: AutoDownReason; runId?: string },
): Promise<SkillRow> {
  const skill = await lockSkill(tx, skillId);
  if (runId && await auditedForRun(tx, skill.userId, "skill.autonomy.down", skillId, runId)) return skill;
  const to = LEVELS[Math.max(0, rank(skill.autonomyLevel) - 1)]!;
  const [updated] = await tx.update(skills).set({ autonomyLevel: to, cleanRunCount: 0 }).where(eq(skills.id, skillId)).returning();
  await audit(tx, {
    userId: skill.userId, actor: "system", action: "skill.autonomy.down", target: skillId,
    detail: [runId && `run ${runId}`, reason, `${skill.autonomyLevel} to ${to}`].filter(Boolean).join(" · "),
  });
  return updated!;
}
