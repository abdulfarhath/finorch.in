/**
 * loop 9.3 (SPEC-2 §2 "Agents page", vcfo-export/Agents.dc.html): one card per agent with its subagent count,
 * the "running" and "waiting on you" chip numbers and an activity line. Call inside `withRequestUser`: RLS
 * (owner_only on agents, subagents, skills, runs) keeps other users' rows out. Names, counts and a date only:
 * never a value (R2, R3). A learning run with no saved subagent yet belongs to no agent and is not counted.
 */
import { agents, asc, desc, eq, isNull, runs, skills, subagents, type Tx } from "@orchesh/db";
import type { AgentPalette, AvatarState, RunStatus } from "@orchesh/shared";
// Relative import (not "@/"): the node test runner does not resolve the app alias.
import { AVATAR_WHO, avatarWhoFor } from "../components/Avatar";

/** Same status groups as the shell (shell-data.ts). */
const LIVE: RunStatus[] = ["queued", "running"];
const WAITING: RunStatus[] = ["waiting_human", "paused", "ready_to_submit", "needs_repair"];
/** The agent's colour: its slug when that is a palette name, else by creation order (same rule as the shell). */
const paletteOf = (slug: string, index: number): AgentPalette =>
  (AVATAR_WHO as readonly string[]).includes(slug) ? (slug as AgentPalette) : avatarWhoFor(index);

export type AgentActivity = {
  /** working = a run is live; waiting = a run waits for you; idle = nothing open. */
  state: Extract<AvatarState, "working" | "waiting" | "idle">;
  /** Subagent of the open run (working / waiting), or of the last run (idle). */
  subagent: string | null;
  /** When the last run ended (idle only). */
  at: Date | null;
};

type AgentCard = {
  id: string;
  /** "A1", "A2"...: position by creation order, as on the design. */
  code: string;
  name: string;
  slug: string;
  /** Names of the agent's subagents, oldest first: the card's one-line description is built from them. */
  subagentNames: string[];
  /** D-166: the agent's skills (id + name, oldest first) for the Agents chart; a skill opens /skills/<id>. */
  skillList: { id: string; name: string }[];
  palette: AgentPalette;
  subagents: number;
  running: number;
  waiting: number;
  activity: AgentActivity;
};

export type AgentsPage = { agents: AgentCard[]; totals: { running: number; waiting: number } };

export async function loadAgentsPage(tx: Tx): Promise<AgentsPage> {
  const list = await tx.select({ id: agents.id, name: agents.name, slug: agents.slug }).from(agents).orderBy(asc(agents.createdAt));
  const subs = await tx.select({ id: subagents.id, agentId: subagents.agentId, name: subagents.name })
    .from(subagents).where(isNull(subagents.mergedInto)).orderBy(asc(subagents.createdAt)); // FIND: a merged-away skill is retired, not listed
  // Newest first, so the first match per agent is its newest run.
  const recent = await tx.select({
    status: runs.status, updatedAt: runs.updatedAt, agentId: subagents.agentId, subagent: subagents.name,
  }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .innerJoin(subagents, eq(subagents.id, skills.subagentId))
    .orderBy(desc(runs.updatedAt));

  const cards = list.map((a, i): AgentCard => {
    const mine = recent.filter((r) => r.agentId === a.id);
    const live = mine.filter((r) => LIVE.includes(r.status));
    const wait = mine.filter((r) => WAITING.includes(r.status));
    const activity: AgentActivity = live[0]
      ? { state: "working", subagent: live[0].subagent, at: null }
      : wait[0]
        ? { state: "waiting", subagent: wait[0].subagent, at: null }
        : { state: "idle", subagent: mine[0]?.subagent ?? null, at: mine[0] ? new Date(mine[0].updatedAt) : null };
    const own = subs.filter((s) => s.agentId === a.id);
    const names = own.map((s) => s.name);
    return {
      id: a.id, code: `A${i + 1}`, name: a.name, subagentNames: names, skillList: own.map((s) => ({ id: s.id, name: s.name })),
      slug: a.slug, palette: paletteOf(a.slug, i),
      subagents: names.length,
      running: live.length, waiting: wait.length, activity,
    };
  });
  return {
    agents: cards,
    totals: { running: cards.reduce((n, c) => n + c.running, 0), waiting: cards.reduce((n, c) => n + c.waiting, 0) },
  };
}
