/**
 * Every read the app shell (side nav + right panel, FX3.3) and the welcome page (FX8.6) make.
 * One module so the data model change (FX1.1 / FX1.2: sessions, run modes) touches one file.
 * Tables used: agents, subagents, skills, runs, run_steps, gate_events, ai_usage, users, rules, api_keys,
 * extension_sessions. Never clients, tasks, consents, deadlines, the queue or autonomy.
 * Every function takes the tx from `withRequestUser`, so all reads are under RLS (own rows only).
 */
import {
  aiUsage, and, agents, apiKeys, asc, chatList, eq, extensionSessions, gateEvents, inArray, isNull, runSteps, runs, rules, skills, sql,
  subagents, users, workSessions, type Tx,
} from "@orchesh/db";
import { ENUMS, type GateKind, type RunMode, type RunStatus, type StepMethod, TERMS } from "@orchesh/shared";
import { AVATAR_WHO, avatarWhoFor, type AvatarState, type AvatarWho } from "../components/Avatar";
import { runName } from "./list-format";
import { requireUser, withRequestUser } from "./session";

/** Menu plan: how many chats the menu lists before "all chats". */
const MENU_CHATS = 5;

const WAITING: RunStatus[] = ["waiting_human", "paused", "ready_to_submit"];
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

export type PendingRule = { id: string; domain: string; action: string; proposed: string };

export type OnMissionItem = {
  runId: string;
  runName: string;
  subagentName: string;
  who: AvatarWho;
  status: RunStatus;
  /** Steps done (run_steps with ok = true). */
  stepsDone: number;
  /** Saved steps of the run's skill that apply (runs.loop_state.stepsTotal, written by the replay loop); undefined
   * for a run without a skill (training) or before the loop has loaded the skill. */
  stepsTotal?: number;
  /** Method of the last step (replay, ai, you …). */
  method?: StepMethod;
  tokens: number;
  /** runs.mode: training / replay / demo / prepare. */
  mode: RunMode;
  /** Title of the run's work session. */
  sessionTitle: string;
};

export type KeyLimit = { used: number; limit: number; pct: number };

export type ShellData = {
  user: { name: string; initials: string };
  agents: ShellAgent[];
  yourTurn: YourTurnItem[];
  pendingRules: PendingRule[];
  onMission: OnMissionItem[];
  tokensThisMonth: number;
  keyLimit: KeyLimit;
  /** Menu plan: the newest chats, shown in the menu (one chat = one agent). */
  chats: { id: string; name: string }[];
};

export type WelcomeStep = { key: "mfa" | "key" | "extension"; done: boolean };

const isGate = (k: string | null): k is GateKind => !!k && (ENUMS.gateKind as readonly string[]).includes(k);
const whoOf = (slug: string, index: number): AvatarWho =>
  (AVATAR_WHO as readonly string[]).includes(slug) ? (slug as AvatarWho) : avatarWhoFor(index);

export function initialsOf(name: string): string {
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

/** Site rules the AI proposed and the user has not confirmed yet (R9 / F-15). */
export async function loadPendingRules(tx: Tx): Promise<PendingRule[]> {
  const rows = await tx.select({ id: rules.id, domain: rules.domain, action: rules.action, verdict: rules.verdict })
    .from(rules)
    .where(and(isNull(rules.approvedAt), eq(rules.reviewNeeded, false)))
    .orderBy(asc(rules.createdAt));
  return rows.map((r) => ({ id: r.id, domain: r.domain, action: r.action, proposed: r.verdict }));
}

/** Live runs (queued, running) with steps done, last method and tokens. */
export async function loadOnMission(tx: Tx, agentList: ShellAgent[]): Promise<OnMissionItem[]> {
  const who = whoMap(agentList);
  const rows = await tx.select({
    runId: runs.id, status: runs.status, tokens: runs.tokensTotal, goal: runs.goal, subagentName: subagents.name, agentId: subagents.agentId,
    mode: runs.mode, sessionTitle: workSessions.title, skillId: runs.skillId, loopState: runs.loopState,
    stepsDone: sql<number>`(select count(*)::int from ${runSteps} where ${runSteps.runId} = ${runs.id} and ${runSteps.ok} = true)`,
    method: sql<StepMethod | null>`(select ${runSteps.method} from ${runSteps} where ${runSteps.runId} = ${runs.id} order by ${runSteps.updatedAt} desc limit 1)`,
  })
    .from(runs)
    .innerJoin(workSessions, eq(workSessions.id, runs.sessionId))
    .leftJoin(skills, eq(skills.id, runs.skillId))
    .leftJoin(subagents, eq(subagents.id, skills.subagentId))
    .where(inArray(runs.status, LIVE))
    .orderBy(asc(runs.createdAt));
  return rows.map((r) => ({
    runId: r.runId, runName: runName({ goal: r.goal, subagent: r.subagentName }), subagentName: r.subagentName ?? TERMS.training, who: agentWho(who, r.agentId), status: r.status,
    stepsDone: r.stepsDone, stepsTotal: r.skillId ? r.loopState.stepsTotal : undefined, method: r.method ?? undefined, tokens: r.tokens,
    mode: r.mode, sessionTitle: r.sessionTitle,
  }));
}

/** Tokens the user spent this month (input + output + cache, as the ai-proxy cap counts them). */
export async function loadTokensThisMonth(tx: Tx): Promise<number> {
  const [s] = await tx.select({
    used: sql<number>`coalesce(sum(${aiUsage.inputT} + ${aiUsage.outputT} + ${aiUsage.cacheReadT} + ${aiUsage.cacheWriteT}), 0)::bigint`
      .mapWith(Number),
  }).from(aiUsage).where(sql`${aiUsage.createdAt} >= ${MONTH_START}`);
  return s?.used ?? 0;
}

/** Share of the monthly token limit (users.settings.monthlyTokenLimit) used this month. */
export async function loadKeyLimit(tx: Tx, userId: string, used: number): Promise<KeyLimit> {
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1);
  const limit = u?.settings.monthlyTokenLimit || DEFAULT_LIMIT;
  return { used, limit, pct: Math.min(999, Math.round((used / limit) * 100)) };
}

/** Everything the shell shows, in one RLS transaction for the signed-in user. */
export async function loadShell(): Promise<ShellData> {
  return withRequestUser(async (tx, user) => {
    const agentList = await loadAgents(tx);
    const [yourTurn, pendingRules, onMission, tokensThisMonth] = [
      await loadYourTurn(tx, agentList),
      await loadPendingRules(tx),
      await loadOnMission(tx, agentList),
      await loadTokensThisMonth(tx),
    ];
    return {
      user: { name: user.name, initials: initialsOf(user.name || user.email) },
      agents: agentList, yourTurn, pendingRules, onMission, tokensThisMonth,
      keyLimit: await loadKeyLimit(tx, user.id, tokensThisMonth),
      chats: (await chatList(tx, MENU_CHATS)).map((c) => ({ id: c.id, name: c.name })),
    };
  });
}

/** Welcome page: the three first-time steps (MFA, API key, extension paired). */
export async function loadWelcome(): Promise<{ name: string; steps: WelcomeStep[]; agents: ShellAgent[] }> {
  const user = await requireUser();
  return withRequestUser(async (tx) => {
    const [u] = await tx.select({ mfa: users.mfaEnabled }).from(users).where(eq(users.id, user.id)).limit(1);
    const [key] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(eq(apiKeys.status, "active")).limit(1);
    const [ext] = await tx.select({ id: extensionSessions.id }).from(extensionSessions)
      .where(eq(extensionSessions.status, "active")).limit(1);
    return {
      name: user.name,
      steps: [
        { key: "mfa", done: !!u?.mfa },
        { key: "key", done: !!key },
        { key: "extension", done: !!ext },
      ],
      agents: await loadAgents(tx),
    };
  });
}
