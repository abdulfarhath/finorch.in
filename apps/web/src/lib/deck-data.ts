/**
 * Reads for the command deck (FX4.3, Main.html): greeting counts, officers with their soldiers, and the route of
 * the last order (you → commander → officer → soldier → site). All under RLS in the caller's tx; names only.
 */
import { asc, chats, desc, eq, inArray, messages, runSteps, runs, skills, sql, subagents, workSessions, type Tx } from "@orchesh/db";
import { DECK_TERMS as T, TERMS } from "@orchesh/shared";
import type { AvatarState, AvatarWho } from "@/components/Avatar";
import { loadOfficers, loadOnMission, loadPendingRules, loadYourTurn, type ShellOfficer } from "./shell-data";
import { runNo } from "./cards/enrich";

export type DeckOfficer = ShellOfficer & { firstSoldier: string | null };

export type RouteNode = { name: string; note: string; state: "on" | "here" | "off"; live?: boolean };

export type DeckRoute = {
  /** "run 0f3a, registration" when the order started a run. */
  caption: string | null;
  nodes: RouteNode[];
  /** Avatars for the officer / soldier nodes. */
  who: AvatarWho | null;
  soldierState: AvatarState;
};

export type DeckData = {
  counts: { live: number; turn: number; soldiers: number };
  officers: DeckOfficer[];
  route: DeckRoute | null;
};

const LIVE = new Set(["queued", "running"]);
const WAIT = new Set(["waiting_human", "paused", "ready_to_submit"]);
const pick = (o: Record<string, unknown> | undefined, k: string) => (typeof o?.[k] === "string" ? (o[k] as string) : undefined);

/** Route of the last order in the latest chat (Main.html "route of your last order"). */
async function lastRoute(tx: Tx, officers: ShellOfficer[]): Promise<DeckRoute | null> {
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
    id: runs.id, status: runs.status, mode: runs.mode, goal: runs.goal, soldier: subagents.name, agentId: subagents.agentId,
    done: sql<number>`(select count(*)::int from ${runSteps} where ${runSteps.runId} = ${runs.id} and ${runSteps.ok} = true)`,
  }).from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(eq(workSessions.chatId, chat.id)).orderBy(desc(runs.createdAt)).limit(1);

  let agentId = run?.agentId ?? pick(data, "agentId");
  let soldier = run?.soldier ?? null;
  if (!soldier && !run) {
    const sid = pick(data, "subagentId");
    if (sid) {
      const [s] = await tx.select({ name: subagents.name, agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, sid)).limit(1);
      soldier = s?.name ?? null;
      agentId ??= s?.agentId;
    }
  }
  const officer = officers.find((o) => o.id === agentId) ?? null;
  const training = run?.mode === "training" || reply?.t === "teach";
  const live = !!run && (LIVE.has(run.status) || WAIT.has(run.status));
  const soldierName = soldier ?? (training ? TERMS.training : null);
  return {
    caption: run ? `run ${runNo(run.id)}${soldierName ? `, ${soldierName.toLowerCase()}` : ""}` : null,
    who: officer?.who ?? null,
    soldierState: !run ? "idle" : WAIT.has(run.status) ? "waiting" : LIVE.has(run.status) ? "working" : run.status === "done" ? "done" : "blocked",
    nodes: [
      { name: T.routeYou, note: T.routeOrderGiven, state: "on" },
      { name: TERMS.orchestrator, note: T.routeBy(by, tok), state: "on" },
      {
        name: officer ? T.routeOfficer(officer.name) : T.routeNoOfficer,
        note: soldier ? T.routePicked(soldier) : training ? T.routeNoSoldier : "",
        state: officer ? "on" : "off",
      },
      {
        name: soldierName?.toLowerCase() ?? T.routeNoSoldier,
        note: run ? (live ? T.routeStep(run.done + 1) : run.status.replaceAll("_", " ")) : "",
        state: run ? (live ? "here" : "on") : "off",
        live,
      },
      { name: T.routeSite, note: T.routeSiteNote, state: run && !live && run.status === "done" ? "on" : "off" },
    ],
  };
}

export async function loadDeck(tx: Tx): Promise<DeckData> {
  const officers = await loadOfficers(tx);
  const firsts = officers.length
    ? await tx.select({ agentId: subagents.agentId, name: subagents.name }).from(subagents)
      .where(inArray(subagents.agentId, officers.map((o) => o.id))).orderBy(asc(subagents.createdAt))
    : [];
  const yourTurn = await loadYourTurn(tx, officers);
  const rulesOpen = await loadPendingRules(tx);
  const onMission = await loadOnMission(tx, officers);
  return {
    counts: {
      live: onMission.length,
      turn: yourTurn.length + rulesOpen.length,
      soldiers: officers.reduce((n, o) => n + o.soldiers, 0),
    },
    officers: officers.map((o) => ({ ...o, firstSoldier: firsts.find((s) => s.agentId === o.id)?.name ?? null })),
    route: await lastRoute(tx, officers),
  };
}
