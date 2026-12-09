/**
 * D-fixg: the end of a learning run asks before it makes a second copy of a skill. A saved skill of the same site and the same
 * action (the run's order action, kept with every run; lib/order-action.ts) is "the same skill again": the result card then
 * offers [Update <skill>] (the draft becomes its next version) and [Save as new], never a silent second skill.
 * Names and ids only (R2). Code compares hosts and the action word the router read; no word lists.
 */
import { and, desc, eq, isNotNull, isNull, ne, skills, subagents, type Tx } from "@orchesh/db";
import { skillOrderAction } from "./order-action";
import { sameHost } from "./route-skill-check";
import { savedSkillHosts } from "./site-check";

/** Saved skills compared at most (the newest first). */
const MAX_COMPARE = 30;

export type SimilarSkill = { subagentId: string; name: string };

/** A saved (approved, signed) skill other than `excludeSubagentId` that works on one of `domains` and does `action`; else null. */
export async function similarSkill(
  tx: Tx, o: { userId: string; domains: readonly string[]; action: string | null | undefined; excludeSubagentId: string; /** Only this skill may match (the server's check of a client's choice). */ only?: string },
): Promise<SimilarSkill | null> {
  if (!o.action || !o.domains.length) return null;
  const saved = await tx.selectDistinct({ id: subagents.id, name: subagents.name, at: subagents.createdAt }).from(subagents)
    .innerJoin(skills, and(eq(skills.subagentId, subagents.id), eq(skills.status, "approved"), isNotNull(skills.kmsSignature)))
    .where(and(eq(subagents.userId, o.userId), isNull(subagents.mergedInto), ne(subagents.id, o.excludeSubagentId), ...(o.only ? [eq(subagents.id, o.only)] : []))).orderBy(desc(subagents.createdAt)).limit(MAX_COMPARE);
  for (const s of saved) {
    if ((await skillOrderAction(tx, s.id)) !== o.action) continue;
    const hosts = await savedSkillHosts(tx, s.id);
    if (hosts.some((h) => o.domains.some((d) => sameHost(h, d)))) return { subagentId: s.id, name: s.name.slice(0, 40) };
  }
  return null;
}
