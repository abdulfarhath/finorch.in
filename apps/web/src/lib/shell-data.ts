/**
 * Every read the app shell (side nav, FX3.3; U9: no right panel) and the welcome page (FX8.6) make.
 * One module so the data model change (FX1.1 / FX1.2: sessions, run modes) touches one file.
 * Tables used: agents, subagents, skills, runs, gate_events, ai_usage, users, chats,
 * extension_sessions. Never clients, tasks, consents, deadlines, the queue or autonomy.
 * Every function takes the tx from `withRequestUser`, so all reads are under RLS (own rows only).
 */
import {
  aiUsage, and, agents, asc, chatList, chatTaskState, eq, gateEvents, inArray, isNull, runs, skills, sql,
  subagents, users, workSessions, type Tx,
} from "@orchesh/db";
import { ENUMS, type GateKind, type RunMode, type RunStatus, TERMS } from "@orchesh/shared";
import { AVATAR_WHO, avatarWhoFor, type AvatarState, type AvatarWho } from "../components/Avatar";
import { runName } from "./list-format";
import { withRequestUser } from "./session";

/** D-165: how many recent chats the chat list (beside the menu, and the chat header popover) shows before "all chats". */
const MENU_CHATS = 12;

const WAITING: RunStatus[] = ["waiting_human", "paused", "ready_to_submit", "needs_repair"];
const LIVE: RunStatus[] = ["queued", "running"];
/** Same window as the monthly cap in packages/ai-proxy (1st of the month, 00:00 UTC). */
const MONTH_START = sql`date_trunc('month', now(), 'UTC')`;
const DEFAULT_LIMIT = 2_000_000;

export type ShellAgent = {
  id: string;
  name: string;
  slug: string;
  who: AvatarWho;
  subagents: number;
  /** working = a run of one of its soldiers is live; waiting = one waits for you; else idle. */
  state: AvatarState;
};

export type YourTurnItem = {
  runId: string;
  /** Short run number for readouts ("run 0f3a"). */
  runName: string;
  subagentName: string;
  who: AvatarWho;
  status: RunStatus;
  /** A real gate (R4) when one is open; null when the run waits without one (stuck, paused, field review). */
  gate: GateKind | null;
  /** M6 E4: the chat that runs it (its your_turn card is there); null: started outside a chat. */
  chatId: string | null;
  /** True when the open hand-over is not a gate (BLOCKED / MISSING_DATA / PORTAL_DOWN, FIX_DECISIONS D-05). */
  handover: boolean;
  since: string;
  /** runs.mode: training / replay / demo / prepare. */
  mode: RunMode;
  /** Title of the run's work session. */
  sessionTitle: string;
  /** The run waits for a value answered in the chat (training ASK, replay MISSING_DATA): "Answer a question". */
  ask: boolean;
  sessionId: string;
};



type KeyLimit = { used: number; limit: number; pct: number };

export type ShellData = {
  user: { name: string; initials: string };
  agents: ShellAgent[];
  tokensThisMonth: number;
  keyLimit: KeyLimit;
  /** Menu plan: the newest chats, shown in the chat list (one chat = one agent); `waiting`: a run waits for you. */
  chats: { id: string; name: string; waiting: boolean }[];
};

const isGate = (k: string | null): k is GateKind => !!k && (ENUMS.gateKind as readonly string[]).includes(k);
const whoOf = (slug: string, index: number): AvatarWho =>
  (AVATAR_WHO as readonly string[]).includes(slug) ? (slug as AvatarWho) : avatarWhoFor(index);

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "")).toUpperCase() || "?";
}

/** Officers in creation order with soldier counts and a state from their live / waiting runs. */
export async function loadAgents(tx: Tx): Promise<ShellAgent[]> {
  const rows = await tx.select({
    id: agents.id, name: agents.name, slug: agents.slug,
    // One-table select: drizzle prints its columns unqualified, so the subquery names its own alias and the outer table.
    subagents: sql<number>`(select count(*)::int from ${subagents} s where s.agent_id = ${agents}.id)`,
  }).from(agents).orderBy(asc(agents.createdAt));

  const busy = await tx.select({ agentId: subagents.agentId, status: runs.status })
    .from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .innerJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(inArray(runs.status, [...WAITING, ...LIVE]));

  return rows.map((a, i) => {
    const mine = busy.filter((b) => b.agentId === a.id);
    const state: AvatarState = mine.some((b) => WAITING.includes(b.status))
      ? "waiting"
      : mine.some((b) => LIVE.includes(b.status)) ? "working" : "idle";
    return { id: a.id, name: a.name, slug: a.slug, who: whoOf(a.slug, i), subagents: a.subagents, state };
  });
}

const whoMap = (agentList: ShellAgent[]) => new Map(agentList.map((o) => [o.id, o.who]));
const agentWho = (who: Map<string, AvatarWho>, agentId: string | null): AvatarWho => (agentId && who.get(agentId)) || "gst";

/** Runs waiting for the user, oldest first, with their open gate (if any). */
export async function loadYourTurn(tx: Tx, agentList: ShellAgent[]): Promise<YourTurnItem[]> {
  const who = whoMap(agentList);
  const rows = await tx.select({
    runId: runs.id, status: runs.status, updatedAt: runs.updatedAt, goal: runs.goal, subagentName: subagents.name, agentId: subagents.agentId,
    kind: gateEvents.kind, openedAt: gateEvents.openedAt, mode: runs.mode, sessionTitle: workSessions.title,
    sessionId: runs.sessionId, loopState: runs.loopState,
    chatId: sql<string | null>`(select c.chat_id from chat_task_state c where c.run_id = ${runs.id} limit 1)`,
  })
    .from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    // A training run has no skill (and so no soldier) yet: left joins keep it in the list.
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .leftJoin(gateEvents, and(eq(gateEvents.runId, runs.id), isNull(gateEvents.closedAt)))
    .where(inArray(runs.status, WAITING))
    .orderBy(asc(sql`coalesce(${gateEvents.openedAt}, ${runs.updatedAt})`));
  return rows.map((r) => ({
    runId: r.runId, runName: runName({ goal: r.goal, subagent: r.subagentName }), subagentName: r.subagentName ?? TERMS.training, who: agentWho(who, r.agentId), status: r.status,
    gate: isGate(r.kind) ? r.kind : null, handover: !!r.kind && !isGate(r.kind), chatId: r.chatId ?? null,
    since: (r.openedAt ?? r.updatedAt).toISOString(),
    mode: r.mode, sessionTitle: r.sessionTitle, sessionId: r.sessionId,
    ask: r.kind === "MISSING_DATA" || (r.mode === "training" && r.loopState.training?.phase === "ask"),
  }));
}

/** Tokens the user spent this month (input + output + cache, as the ai-proxy cap counts them). */
export async function loadTokensThisMonth(tx: Tx): Promise<number> {
  const [s] = await tx.select({
    used: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + round(${aiUsage.cacheReadT} * 0.1) + round(${aiUsage.cacheWriteT} * 1.25)), 0)::bigint`
      .mapWith(Number),
  }).from(aiUsage).where(sql`${aiUsage.createdAt} >= ${MONTH_START}`);
  return s?.used ?? 0;
}

/** Share of the monthly token limit (users.settings.monthlyTokenLimit) used this month. */
async function loadKeyLimit(tx: Tx, userId: string, used: number): Promise<KeyLimit> {
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const limit = u?.settings.monthlyTokenLimit || DEFAULT_LIMIT;
  return { used, limit, pct: Math.min(999, Math.round((used / limit) * 100)) };
}

/**
 * D-rev18 (replaces the your-turn count): each chat with `waiting` = the run of its task waits for the user
 * (waiting_human, paused, ready_to_submit). One query for all the chats, under RLS.
 */
export async function withWaiting(tx: Tx, chats: readonly { id: string; name: string }[]): Promise<{ id: string; name: string; waiting: boolean }[]> {
  const ids = chats.map((c) => c.id);
  const rows = ids.length
    ? await tx.select({ chatId: chatTaskState.chatId })
      .from(chatTaskState)
      .innerJoin(runs, eq(runs.id, chatTaskState.runId))
      .where(and(inArray(chatTaskState.chatId, ids), inArray(runs.status, WAITING)))
    : [];
  const waits = new Set(rows.map((r) => r.chatId));
  return chats.map((c) => ({ id: c.id, name: c.name, waiting: waits.has(c.id) }));
}

/** Everything the shell shows, in one RLS transaction for the signed-in user. */
export async function loadShell(): Promise<ShellData> {
  return withRequestUser(async (tx, user) => {
    const agentList = await loadAgents(tx);
    // U3 / U9 (D-165): no your-turn count and no right panel any more: what needs the user is a card in the chat.
    const tokensThisMonth = await loadTokensThisMonth(tx);
    return {
      user: { name: user.name, initials: initialsOf(user.name || user.email) },
      agents: agentList, tokensThisMonth,
      keyLimit: await loadKeyLimit(tx, user.id, tokensThisMonth),
      chats: await withWaiting(tx, await chatList(tx, MENU_CHATS)),
    };
  });
}
