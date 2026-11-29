/**
 * loop 9.2 (SPEC-2 §2 "Saved list on Home"): the user's saved subagents = subagents with an approved, signed
 * skill. Call inside `withRequestUser`: RLS (owner_only on agents, subagents, skills, runs) keeps other users'
 * rows out; the query itself keeps only approved and signed skills. Names, ids and a palette only: no value.
 */
import { agents, and, asc, eq, isNotNull, runs, skills, sql, subagents, type Tx } from "@orchesh/db";
import type { AgentPalette } from "@orchesh/shared";
import { AVATAR_WHO, avatarWhoFor } from "../components/Avatar";
import type { SavedSubagent } from "./home-suggestions";

export interface SavedSubagentRow extends SavedSubagent {
  /** The agent's colour: its slug when that is a palette name, else by creation order (same rule as the shell). */
  palette: AgentPalette;
}

export async function loadSavedSubagents(tx: Tx): Promise<SavedSubagentRow[]> {
  const rows = await tx.select({
    subagentId: subagents.id,
    agentId: subagents.agentId,
    name: subagents.name,
    agentName: agents.name,
    lastRunAt: sql<string | null>`to_char(max(${runs.createdAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`,
  }).from(skills)
    .innerJoin(subagents, eq(subagents.id, skills.subagentId))
    .innerJoin(agents, eq(agents.id, subagents.agentId))
    .leftJoin(runs, eq(runs.skillId, skills.id))
    .where(and(eq(skills.status, "approved"), isNotNull(skills.approvedAt), isNotNull(skills.kmsSignature)))
    .groupBy(subagents.id, subagents.agentId, subagents.name, agents.name)
    .orderBy(asc(agents.name), asc(subagents.name));
  if (!rows.length) return [];
  const list = await tx.select({ id: agents.id, slug: agents.slug }).from(agents).orderBy(asc(agents.createdAt));
  const palette = (agentId: string): AgentPalette => {
    const i = list.findIndex((a) => a.id === agentId);
    const slug = list[i]?.slug ?? "";
    return (AVATAR_WHO as readonly string[]).includes(slug) ? (slug as AgentPalette) : avatarWhoFor(Math.max(i, 0));
  };
  return rows.map((r) => ({ ...r, palette: palette(r.agentId) }));
}
