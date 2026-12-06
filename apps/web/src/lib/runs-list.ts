/**
 * Read side of the Runs page (FX8.1, Runs.html). Every read takes the tx from `withRequestUser` (RLS, own rows only).
 * Structure only: soldier / session titles, states, counts and tokens. Never a session value (R2, R3).
 */
import {
  agents, and, desc, eq, gateEvents, inArray, isNull, runSteps, runs, skills, sql, subagents, workSessions, type Tx,
} from "@orchesh/db";
import type { RunMode, RunStatus } from "@orchesh/shared";
import { type AvatarState, type AvatarWho } from "../components/Avatar";
import { loadAgents } from "./shell-data";

export const RUN_FILTERS = ["all", "running", "your_turn", "failed", "done"] as const;
export type RunFilter = (typeof RUN_FILTERS)[number];

const BY_FILTER: Record<Exclude<RunFilter, "all">, RunStatus[]> = {
  running: ["queued", "running"],
  your_turn: ["waiting_human", "paused", "ready_to_submit", "needs_repair"],
  failed: ["failed", "stopped"],
  done: ["done"],
};

/** Newest runs shown at most. */
// shortcut: one page of the newest 200 runs, no paging — upgrade: keyset paging on (created_at, id) with a "more" link
export const RUNS_LIMIT = 200;

export type RunRow = {
  id: string;
  status: RunStatus;
  mode: RunMode;
  /** Training run with no saved soldier yet: the order text, shown as "<goal> (new)". */
  goal: string | null;
  agent: string | null;
  subagent: string | null;
  who: AvatarWho;
  sessionTitle: string;
  /** Open gate kind (LOGIN, OTP …) or hand-over kind, if any. */
  gate: string | null;
  stepsDone: number;
  tokens: number;
  at: Date;
  /** The run's skill is a draft (training done, not saved and signed yet): the row offers "save". */
  draftSkillId: string | null;
};

export function avatarStateOfRun(r: Pick<RunRow, "status">): AvatarState {
  switch (r.status) {
    case "queued":
    case "running":
      return "working";
    case "waiting_human":
    case "paused":
    case "ready_to_submit":
    case "needs_repair":
      return "waiting";
    case "failed":
    case "stopped":
      return "blocked";
    case "done":
      return "done";
  }
}

/** Count of runs per filter tab. */
export async function runCounts(tx: Tx): Promise<Record<RunFilter, number>> {
  const rows = await tx.select({ status: runs.status, n: sql<number>`count(*)::int` }).from(runs).groupBy(runs.status);
  const out: Record<RunFilter, number> = { all: 0, running: 0, your_turn: 0, failed: 0, done: 0 };
  for (const r of rows) {
    out.all += r.n;
    for (const [f, statuses] of Object.entries(BY_FILTER)) if (statuses.includes(r.status)) out[f as RunFilter] += r.n;
  }
  return out;
}

/** Newest runs first, with soldier, officer palette, session title, open gate and steps done. */
export async function loadRuns(tx: Tx, filter: RunFilter, opts: { subagentId?: string; limit?: number } = {}): Promise<RunRow[]> {
  const agentList = await loadAgents(tx);
  const who = new Map(agentList.map((o) => [o.id, o.who]));
  const where = and(
    filter === "all" ? undefined : inArray(runs.status, BY_FILTER[filter]),
    opts.subagentId ? eq(skills.subagentId, opts.subagentId) : undefined,
  );
  const rows = await tx.select({
    id: runs.id, status: runs.status, mode: runs.mode, goal: runs.goal, tokens: runs.tokensTotal, at: runs.createdAt,
    sessionTitle: workSessions.title, skillId: runs.skillId, skillStatus: skills.status,
    subagent: subagents.name, agentId: agents.id, agent: agents.name, gate: gateEvents.kind,
    stepsDone: sql<number>`(select count(*)::int from ${runSteps} where ${runSteps.runId} = ${runs.id} and ${runSteps.ok} = true)`,
  })
    .from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .leftJoin(agents, eq(agents.id, subagents.agentId))
    .leftJoin(gateEvents, and(eq(gateEvents.runId, runs.id), isNull(gateEvents.closedAt)))
    .where(where)
    .orderBy(desc(runs.createdAt))
    .limit(opts.limit ?? RUNS_LIMIT);
  return rows.map((r) => ({
    id: r.id, status: r.status, mode: r.mode, goal: r.goal,
    agent: r.agent, subagent: r.subagent,
    // A training run without a soldier yet takes the "new officer" palette.
    who: (r.agentId && who.get(r.agentId)) || "sand",
    sessionTitle: r.sessionTitle, gate: r.gate, stepsDone: r.stepsDone, tokens: r.tokens, at: r.at,
    draftSkillId: r.skillId && r.skillStatus === "draft" ? r.skillId : null,
  }));
}
