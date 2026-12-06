/**
 * M5 D4: before a NEW order starts learning, look for a saved subagent that does the same thing (goal + site, scored
 * by lib/intent-match.ts). Call inside `withRequestUser`: RLS keeps other users' rows out. The order text is compared
 * in code only; the card shows the subagent's name, never a value.
 */
import { and, desc, eq, isNotNull, runs, skills, subagents, type Tx } from "@orchesh/db";
import type { TemplateCardValue } from "@/components/templates/parse";
import { knownMatch, type IntentCandidate } from "./intent-match";
import { tokens } from "./orchestrator-keywords";
import { savedSkillHosts } from "./site-check";
import { relearnDue } from "./engine/relearn";

/** Saved subagents read at most (the saved list is small). */
const MAX_SAVED = 200;
/** Candidates that share a word with the order whose sites are read (a signed skill is verified for each). */
const MAX_NEAR = 5;

type KnownSubagent = { subagentId: string; agentId: string; name: string; score: number };

export async function knownSubagent(tx: Tx, order: string): Promise<KnownSubagent | null> {
  const saved = await tx.selectDistinct({
    id: subagents.id, agentId: subagents.agentId, name: subagents.name, examples: subagents.examples, keywords: subagents.keywords,
  }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .limit(MAX_SAVED);
  if (!saved.length) return null;
  // The order each subagent was learned from: the newest training run of any of its versions.
  const learned = await tx.select({ subagentId: skills.subagentId, goal: runs.goal }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(and(eq(runs.mode, "training"), isNotNull(runs.goal)))
    .orderBy(desc(runs.createdAt)).limit(500);
  const goalOf = new Map<string, string>();
  for (const r of learned) if (r.goal && !goalOf.has(r.subagentId)) goalOf.set(r.subagentId, r.goal);
  const words = new Set(tokens(order));
  const near = saved
    .map((s) => ({ ...s, goal: goalOf.get(s.id) ?? "" }))
    .map((s) => ({ s, shared: [s.goal, s.name, ...s.examples, ...s.keywords].flatMap(tokens).filter((t) => words.has(t)).length }))
    .filter((x) => x.shared > 0)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, MAX_NEAR);
  if (!near.length) return null;
  const cands: (IntentCandidate & { agentId: string })[] = [];
  for (const { s } of near) {
    if (await relearnDue(tx, s.id)) continue; // CORE2-3 RC-9: 2 replays in a row needed repair: the order learns again
    cands.push({
      subagentId: s.id, agentId: s.agentId, name: s.name, goal: s.goal, examples: s.examples, keywords: s.keywords,
      sites: await savedSkillHosts(tx, s.id),
    });
  }
  const hit = knownMatch(order, cands);
  return hit ? { subagentId: hit.subagentId, agentId: hit.agentId, name: hit.name, score: hit.score } : null;
}

/** "I know this one: <name>." with [run it] (run_start) and [learn again] (teach_start, the learning the router chose). */
export function knownCard(k: KnownSubagent, learn: { taskText: string; agentId?: string; startUrl?: string }): TemplateCardValue {
  const name = k.name.slice(0, 120);
  return {
    t: "text", v: 1,
    data: {
      markdown: `I know this one: **${name}**. Run it, or learn it again.`,
      known: {
        subagentId: k.subagentId, name, taskText: learn.taskText.slice(0, 200),
        ...(learn.agentId ? { agentId: learn.agentId } : {}),
        ...(learn.startUrl ? { startUrl: learn.startUrl } : {}),
      },
    },
  };
}
