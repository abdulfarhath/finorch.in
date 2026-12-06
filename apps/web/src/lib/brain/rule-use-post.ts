/**
 * M12 J9 (b): posts "using your rule: …" under the steps, once per rule per run (pure part: rule-use.ts).
 */
import type { Tx } from "@orchesh/db";
import { ruleUseLine, rulesToSay, type Rule } from "./rule-use";

// shortcut: the "said" set per run lives in process memory, so a server restart may say a rule once more — upgrade: keep the said rule ids in runs.loop_state
const g = globalThis as unknown as { orcheshRulesSaid?: Map<string, Set<string>> };
const saidByRun = (g.orcheshRulesSaid ??= new Map());

/**
 * Posts the line for rules not said yet in this run. In a savepoint and never throws: a failed line must not stop the
 * explorer's step.
 */
export async function sayRulesUsed(tx: Tx, r: { userId: string; sessionId: string; runId: string }, rules: readonly Rule[]): Promise<void> {
  const said = saidByRun.get(r.runId) ?? new Set<string>();
  const fresh = rulesToSay(rules, said);
  if (!fresh.length) return;
  try {
    // Loaded on use: explorer.ts (and its root tsx tests) must not pull in the "@/" chat writer at import time.
    const { appendRunCard } = await import("../engine/replay-cards");
    await tx.transaction(async (sp) => {
      await appendRunCard(sp, r.userId, r.sessionId, { t: "text", v: 1, data: { markdown: ruleUseLine(fresh) } }, r.runId);
    });
    for (const x of fresh) said.add(x.id);
    saidByRun.set(r.runId, said);
    if (saidByRun.size > 500) saidByRun.delete(saidByRun.keys().next().value!);
  } catch (e) {
    console.error(`rule line: run ${r.runId} failed: ${e instanceof Error ? e.name : typeof e}`);
  }
}
