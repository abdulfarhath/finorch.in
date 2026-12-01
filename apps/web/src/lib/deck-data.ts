/**
 * Reads for the command deck (FX4.3, Main.html): greeting counts, officers with their soldiers, and the route of
 * the last order (you → commander → officer → soldier → site). All under RLS in the caller's tx; names only.
 */
import { asc, chats, desc, eq, inArray, messages, runSteps, runs, skills, sql, subagents, workSessions, type Tx } from "@orchesh/db";
import { DECK_TERMS as T, TERMS } from "@orchesh/shared";
import type { AvatarState, AvatarWho } from "@/components/Avatar";
import { loadAgents, loadOnMission, loadPendingRules, loadYourTurn, type ShellAgent } from "./shell-data";
import { runNo } from "./cards/enrich";

export type DeckAgent = ShellAgent & { firstSubagent: string | null };

export type RouteNode = { name: string; note: string; state: "on" | "here" | "off"; live?: boolean };

export type DeckRoute = {
  /** "run 0f3a, registration" when the order started a run. */
  caption: string | null;
  nodes: RouteNode[];
  /** Avatars for the officer / soldier nodes. */
  who: AvatarWho | null;
  subagentState: AvatarState;
};

export type DeckData = {
  counts: { live: number; turn: number; subagents: number };
  agents: DeckAgent[];
  route: DeckRoute | null;
};

const LIVE = new Set(["queued", "running"]);
const WAIT = new Set(["waiting_human", "paused", "ready_to_submit"]);
const pick = (o: Record<string, unknown> | undefined, k: string) => (typeof o?.[k] === "string" ? (o[k] as string) : undefined);

/** Route of the last order in the latest chat (Main.html "route of your last order"). */
async function lastRoute(tx: Tx, agents: ShellAgent[]): Promise<DeckRoute | null> {
  const [chat] = await tx.select({ id: chats.id }).from(chats).orderBy(desc(chats.createdAt)).limit(1);
  if (!chat) return null;
  const rows = await tx.select({ role: messages.role, card: messages.card }).from(messages)
    .where(eq(messages.chatId, chat.id)).orderBy(desc(messages.createdAt), desc(messages.id)).limit(20);
  const lastUser = rows.findIndex((m) => m.role === "user");
  if (lastUser < 0) return null;
  // The first assistant card after the order is the commander's route answer.
  const reply = rows.slice(0, lastUser).reverse().find((m) => m.role === "assistant")?.card as Record<string, unknown> | undefined;
  const data = reply?.data as Record<string, unknown> | undefined;
  const by = (reply?.by === "router" || reply?.by === "ai" ? reply.by : "code") as "router" | "ai" | "code";
  const tok = typeof reply?.tok === "number" ? reply.tok : 0;

  const [run] = await tx.select({
    id: runs.id, status: runs.status, mode: runs.mode, goal: runs.goal, subagent: subagents.name, agentId: subagents.agentId,
    done: sql<number>`(select count(*)::int from ${runSteps} where ${runSteps.runId} = ${runs.id} and ${runSteps.ok} = true)`,
  }).from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(workSessions.chatId, chat.id)).orderBy(desc(runs.createdAt)).limit(1);

  let agentId = run?.agentId ?? pick(data, "agentId");
  let subagent = run?.subagent ?? null;
  if (!subagent && !run) {
    const sid = pick(data, "subagentId");
    if (sid) {
      const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, sid)).limit(1);
      subagent = s?.name ?? null;
      agentId ??= s?.agentId;
    }
  }
  const agent = agents.find((o) => o.id === agentId) ?? null;
  const training = run?.mode === "training" || reply?.t === "teach";
  const live = !!run && (LIVE.has(run.status) || WAIT.has(run.status));
  const subagentName = subagent ?? (training ? TERMS.training : null);
  return {
    caption: run ? `run ${runNo(run.id)}${subagentName ? `, ${subagentName.toLowerCase()}` : ""}` : null,
    who: agent?.who ?? null,
    subagentState: !run ? "idle" : WAIT.has(run.status) ? "waiting" : LIVE.has(run.status) ? "working" : run.status === "done" ? "done" : "blocked",
    nodes: [
      { name: T.routeYou, note: T.routeOrderGiven, state: "on" },
      { name: TERMS.orchestrator, note: T.routeBy(by, tok), state: "on" },
      {
        name: agent ? T.routeAgent(agent.name) : T.routeNoAgent,
        note: subagent ? T.routePicked(subagent) : training ? T.routeNoSubagent : "",
        state: agent ? "on" : "off",
      },
      {
        name: subagentName?.toLowerCase() ?? T.routeNoSubagent,
        note: run ? (live ? T.routeStep(run.done + 1) : run.status.replaceAll("_", " ")) : "",
        state: run ? (live ? "here" : "on") : "off",
        live,
      },
      { name: T.routeSite, note: T.routeSiteNote, state: run && !live && run.status === "done" ? "on" : "off" },
    ],
  };
}

export async function loadDeck(tx: Tx): Promise<DeckData> {
  const agents = await loadAgents(tx);
  const firsts = agents.length
    ? await tx.select({ agentId: subagents.agentId, name: subagents.name }).from(subagents)
      .where(inArray(subagents.agentId, agents.map((o) => o.id))).orderBy(asc(subagents.createdAt))
    : [];
  const yourTurn = await loadYourTurn(tx, agents);
  const rulesOpen = await loadPendingRules(tx);
  const onMission = await loadOnMission(tx, agents);
  return {
    counts: {
      live: onMission.length,
      turn: yourTurn.length + rulesOpen.length,
      subagents: agents.reduce((n, o) => n + o.subagents, 0),
    },
    agents: agents.map((o) => ({ ...o, firstSubagent: firsts.find((s) => s.agentId === o.id)?.name ?? null })),
    route: await lastRoute(tx, agents),
  };
}
