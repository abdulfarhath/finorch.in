/**
 * Lane rules #9: the owner's failure rule ends a replay run cleanly. The decision is pure (`ruleStopFor`: the page's
 * kept labels, roles and states against the skill's failure rules, only once a step was done). The end is one
 * transaction (`endByRule`): status done, runs.outcome = the owner's outcome words, an audit row, `ruleEnd` in the
 * loop state and a result card that says the outcome. No repair of any kind starts: loop.ts calls this before the
 * self-heal, the retry ladder, the hand-over and needs_repair (see the three hooks there). R3-safe: element labels,
 * roles and states only; a secret field is never read; no value is ever stored (rule id and owner's outcome only).
 */
import { audit, eq, isTerminal, runs, sql, transition, type Tx } from "@orchesh/db";
import { RUN_CARD_TERMS, zRunStatus, type FailureRule, type SkillRules } from "@orchesh/shared";
import { failureHit, type RuleEl } from "./skill-rules";
import { resultCard, writeReplayCard } from "./replay-cards";

const S = zRunStatus.enum;

/** The failure rule the page matches, or undefined. A rule never fires before the run has done a step (the start page). */
export function ruleStopFor(rules: SkillRules | undefined, els: readonly RuleEl[], stepDone: boolean): FailureRule | undefined {
  return stepDone ? failureHit(rules, els) : undefined;
}

/** Thrown inside execute() / look() so the resolver stops at once (no heal turn); loop.ts reads `st.ruleHit`. */
export class RuleStopError extends Error {
  constructor() { super("rule_stop"); this.name = "RuleStopError"; }
}

/**
 * Ends the run by `rule` (status done, outcome words). Only a run the engine is driving (running) ends this way: a run
 * that waits for the user, is paused or already ended is left alone. Returns the new status, or undefined when nothing changed.
 */
export async function endByRule(
  t: Tx, a: { runId: string; userId: string; sessionId: string | null; name: string; rule: FailureRule },
): Promise<typeof S.done | undefined> {
  const [cur] = await t.select({ status: runs.status }).from(runs).where(eq(runs.id, a.runId)).for("update");
  if (!cur || isTerminal(cur.status) || cur.status !== S.running) return undefined;
  const ruleEnd = { id: a.rule.id, outcome: a.rule.outcome };
  await t.update(runs).set({
    outcome: a.rule.outcome,
    loopState: sql`coalesce(${runs.loopState}, '{}'::jsonb) || ${JSON.stringify({ ruleEnd })}::jsonb`,
  }).where(eq(runs.id, a.runId));
  await transition(t, a.runId, S.done);
  await audit(t, { userId: a.userId, actor: "system", action: "run.rule_end", target: a.runId, detail: `${a.rule.id} · ${a.rule.outcome}` });
  await writeReplayCard(t, a.userId, a.sessionId, await resultCard(t, a.runId, RUN_CARD_TERMS.ruleStop.summary(a.name, a.rule.outcome)));
  return S.done;
}
