/**
 * CORE2-5 (SPEC-5 §5.4, R-5 / R-6, A4): a chat's run slot, the chat's own agent and skill, and the run's tab pin.
 * Every function runs inside the caller's transaction (withUser: RLS, the caller's own rows only).
 */
import { and, eq, isNull, notInArray, or } from "drizzle-orm";
import type { RunMode, RunStatus } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { RunError, SLOT_FREE_STATUSES } from "./runs.ts";
import { agents, chats, chatTaskState, controllerEvents, runs, subagents } from "./schema.ts";

export type ChatActiveRun = { id: string; status: RunStatus; mode: RunMode; startedAt: Date | null };

/**
 * The run that holds this chat's slot (not done, failed, stopped or paused), or null. A waiting run (waiting_human,
 * needs_repair) holds it; another chat's run never counts (RN-4).
 */
export async function activeRunForChat(tx: Tx, chatId: string): Promise<ChatActiveRun | null> {
  const [r] = await tx.select({ id: runs.id, status: runs.status, mode: runs.mode, startedAt: runs.startedAt }).from(runs)
    .where(and(eq(runs.chatId, chatId), notInArray(runs.status, [...SLOT_FREE_STATUSES]))).limit(1);
  return r ?? null;
}

export type ChatAgentSkill = { agentId: string | null; subagentId: string | null };

/** R-6: the chat's agent and skill (code: subagent), or null when the chat is not the caller's. */
export async function chatAgentSkill(tx: Tx, chatId: string): Promise<ChatAgentSkill | null> {
  const [c] = await tx.select({ agentId: chats.agentId, subagentId: chats.subagentId }).from(chats).where(eq(chats.id, chatId)).limit(1);
  return c ?? null;
}

/**
 * R-6: sets the chat's agent and/or skill. A skill always brings its own agent (a skill sits under one agent), so
 * `subagentId` sets both; `agentId` alone keeps the chat's skill. Called when the chat's first run starts and when
 * its skill is saved.
 */
export async function setChatAgentSkill(tx: Tx, chatId: string, s: { agentId?: string; subagentId?: string }): Promise<void> {
  if (s.subagentId) {
    const [sub] = await tx.select({ agentId: subagents.agentId }).from(subagents).where(eq(subagents.id, s.subagentId)).limit(1);
    if (!sub) return; // RLS: not the caller's skill
    await tx.update(chats).set({ agentId: sub.agentId, subagentId: s.subagentId }).where(eq(chats.id, chatId));
    return;
  }
  if (!s.agentId) return;
  // A foreign key check ignores RLS: look the agent up under RLS first, so a chat never links another user's agent.
  const [a] = await tx.select({ id: agents.id }).from(agents).where(eq(agents.id, s.agentId)).limit(1);
  if (a) await tx.update(chats).set({ agentId: a.id }).where(eq(chats.id, chatId));
}

/**
 * A4: pins the run's tab. Written once (only while runs.tab_id is null), from the first snapshot the gateway gets; a
 * later tab never moves the pin. A new pin is also kept as the chat's tab (chat_task_state.tab_id) for its next run.
 * Returns the run's pinned tab and whether this call pinned it.
 */
export async function setRunTab(
  tx: Tx, runId: string, tabId: number, origin: string | null,
): Promise<{ tabId: number | null; origin: string | null; pinnedNow: boolean }> {
  // D-rev21: a run that kept its site (re-pin after [use this tab]) takes only a tab on that site.
  const site = origin ? or(isNull(runs.tabOrigin), eq(runs.tabOrigin, origin)) : isNull(runs.tabOrigin);
  const [set] = await tx.update(runs).set({ tabId, tabOrigin: origin }).where(and(eq(runs.id, runId), isNull(runs.tabId), site))
    .returning({ tabId: runs.tabId, origin: runs.tabOrigin, chatId: runs.chatId });
  if (set) {
    if (set.chatId) await tx.update(chatTaskState).set({ tabId }).where(eq(chatTaskState.chatId, set.chatId));
    return { tabId: set.tabId, origin: set.origin, pinnedNow: true };
  }
  const [r] = await tx.select({ tabId: runs.tabId, origin: runs.tabOrigin }).from(runs).where(eq(runs.id, runId)).limit(1);
  return { tabId: r?.tabId ?? null, origin: r?.origin ?? null, pinnedNow: false };
}

/**
 * CORE2-5 phase 2 [use this tab]: clears an open run's pin (runs.tab_id; tab_origin stays), so the next snapshot pins the
 * tab the user chose (setRunTab). The only way a pin changes; the user asks for it. RLS: only the caller's run.
 * Returns false when the run is not found or has ended.
 */
export async function unpinRun(tx: Tx, runId: string): Promise<boolean> {
  // D-rev21: the site (tab_origin) stays: only a tab on it may take the run (setRunTab checks it).
  const rows = await tx.update(runs).set({ tabId: null })
    .where(and(eq(runs.id, runId), notInArray(runs.status, ["done", "failed", "stopped"]))).returning({ id: runs.id });
  return rows.length > 0;
}

/**
 * D-rev20 (CORE2-2 idempotency): claims a user event id for this chat. INSERT … ON CONFLICT DO NOTHING on
 * (user_id, event_id): true only when the row is new, so one user event runs once. user_id = app_user_id() (RLS).
 * RunError not_found when the chat is not the caller's.
 */
export async function claimEvent(tx: Tx, chatId: string, eventId: string): Promise<boolean> {
  if (!eventId || eventId.length > 200) throw new RangeError("The event id must be 1 to 200 characters.");
  // The FK check on chat_id does not go through RLS: the chat must be the caller's (RLS select) before the insert.
  const [chat] = await tx.select({ id: chats.id }).from(chats).where(eq(chats.id, chatId)).limit(1);
  if (!chat) throw new RunError("not_found", "Chat not found.");
  const rows = await tx.insert(controllerEvents).values({ eventId, chatId }).onConflictDoNothing().returning({ eventId: controllerEvents.eventId });
  return rows.length > 0;
}

/** The tab a new run of this chat should use: the chat's kept tab (chat_task_state.tab_id), or null. */
export async function chatTab(tx: Tx, chatId: string): Promise<number | null> {
  const [t] = await tx.select({ tabId: chatTaskState.tabId }).from(chatTaskState).where(eq(chatTaskState.chatId, chatId)).limit(1);
  return t?.tabId ?? null;
}
