/**
 * Read side of the Officers page (FX8.2, Officers.html). Tx from `withRequestUser` (RLS). Structure and counts only.
 * No autonomy (F-09): a soldier is ready when it has a signed version.
 */
import { agents, asc, desc, eq, runs, skills, sql, subagents, type Tx } from "@orchesh/db";
import type { AvatarState, AvatarWho } from "@/components/Avatar";
import { loadOfficers, type ShellOfficer } from "./shell-data";
import { lastRuns } from "./skill-pages";

export type SoldierState = "ready" | "save" | "failed" | "none";

export type SoldierRow = {
  id: string;
  name: string;
  agentId: string;
  officer: string;
  officerSlug: string;
  who: AvatarWho;
  /** Signed (approved) version, if any. */
  live: number | null;
  /** Newest draft skill (training done, not saved and signed). */
  draftSkillId: string | null;
  runs: number;
  avgTokens: number | null;
  state: SoldierState;
  avatar: AvatarState;
};

export function soldierState(s: { live: number | null; draftSkillId: string | null; lastFailed: boolean }): SoldierState {
  if (s.draftSkillId) return "save";
  if (!s.live) return "none";
  return s.lastFailed ? "failed" : "ready";
}

const AVATAR: Record<SoldierState, AvatarState> = { ready: "idle", save: "waiting", failed: "blocked", none: "idle" };

/** Officers (with palette + state) and every soldier with version, run count, avg tokens and state. */
export async function loadOfficersPage(tx: Tx): Promise<{ officers: ShellOfficer[]; soldiers: SoldierRow[] }> {
  const officers = await loadOfficers(tx);
  const who = new Map(officers.map((o) => [o.id, o.who]));
  const subs = await tx.select({
    id: subagents.id, name: subagents.name, agentId: agents.id, officer: agents.name, officerSlug: agents.slug,
  }).from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId))
    .orderBy(asc(agents.createdAt), asc(subagents.createdAt));

  const versions = await tx.select({ id: skills.id, subagentId: skills.subagentId, version: skills.version, status: skills.status })
    .from(skills).orderBy(desc(skills.version));
  const stats = await tx.select({
    subagentId: skills.subagentId,
    n: sql<number>`count(*)::int`,
    avg: sql<number | null>`(avg(${runs.tokensTotal}) filter (where ${runs.status} = 'done'))::int`,
  }).from(runs).innerJoin(skills, eq(skills.id, runs.skillId)).groupBy(skills.subagentId);
  const last = await lastRuns(tx, subs.map((s) => s.id));

  const soldiers = subs.map((s) => {
    const mine = versions.filter((v) => v.subagentId === s.id);
    const live = mine.find((v) => v.status === "approved")?.version ?? null;
    const draftSkillId = mine.find((v) => v.status === "draft")?.id ?? null;
    const st = stats.find((x) => x.subagentId === s.id);
    const l = last.get(s.id);
    const state = soldierState({ live, draftSkillId, lastFailed: l?.status === "failed" });
    return {
      ...s, who: who.get(s.agentId) ?? "gst", live, draftSkillId, runs: st?.n ?? 0, avgTokens: st?.avg ?? null,
      state, avatar: AVATAR[state],
    };
  });
  return { officers, soldiers };
}
