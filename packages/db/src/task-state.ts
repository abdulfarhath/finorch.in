/**
 * M3 D1: working memory of a chat's task (`chat_task_state`, one row per chat). Call inside `withUser` (the web app:
 * `withRequestUser`), so RLS (owner_only) shows and accepts only the caller's rows. The caller PII-checks `goal`
 * (the user's own order words) before it gets here; nothing here holds a session value (R2).
 */
import { eq, or, sql } from "drizzle-orm";
import type { TaskStateStatus } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { chatTaskState, runs } from "./schema.ts";

type TaskStateInput = {
  userId: string; chatId: string; runId?: string | null; goal: string; site?: string | null; status: TaskStateStatus;
};

/** Writes (or replaces) the task of one chat. A missing site keeps the one already known. */
export async function putTaskState(tx: Tx, s: TaskStateInput): Promise<void> {
  const row = { userId: s.userId, chatId: s.chatId, runId: s.runId ?? null, goal: s.goal.slice(0, 500), site: s.site ?? null, status: s.status };
  await tx.insert(chatTaskState).values(row).onConflictDoUpdate({
    target: chatTaskState.chatId,
    set: {
      runId: row.runId, goal: row.goal, status: row.status, updatedAt: sql`now()`,
      site: sql`coalesce(excluded.site, ${chatTaskState.site})`,
    },
  });
}

/** The run ended: its chat's task is done (the follow-up window starts at updated_at). A known site is kept. */
export async function markTaskDone(tx: Tx, runId: string, site?: string | null): Promise<void> {
  await tx.update(chatTaskState)
    .set({ status: "done", updatedAt: sql`now()`, ...(site ? { site: sql`coalesce(${chatTaskState.site}, ${site})` } : {}) })
    .where(eq(chatTaskState.runId, runId));
}

/** The task of one chat, or null. No user filter here: RLS keeps other users' rows out. */
export async function chatTaskStateOf(tx: Tx, chatId: string) {
  const [r] = await tx.select({
    runId: chatTaskState.runId, goal: chatTaskState.goal, site: chatTaskState.site, status: chatTaskState.status, updatedAt: chatTaskState.updatedAt,
    summary: chatTaskState.summary, parkedRunId: chatTaskState.parkedRunId,
    brainSummary: chatTaskState.brainSummary, brainSummaryTurns: chatTaskState.brainSummaryTurns,
  }).from(chatTaskState).where(eq(chatTaskState.chatId, chatId)).limit(1);
  return r ?? null;
}

/** M12 J7: the chat's parked run (paused for a side task), or null to clear it. Ids only. */
export async function setParkedRun(tx: Tx, chatId: string, runId: string | null): Promise<void> {
  await tx.update(chatTaskState).set({ parkedRunId: runId, updatedAt: sql`now()` }).where(eq(chatTaskState.chatId, chatId));
}

/**
 * M12 J9: the brain's rolling summary of the chat's older turns (the caller scrubbed it: value-blind) and how many of
 * the oldest messages it covers.
 */
export async function putBrainSummary(tx: Tx, chatId: string, summary: string, upto: number): Promise<void> {
  await tx.update(chatTaskState).set({ brainSummary: summary.slice(0, 1200), brainSummaryTurns: upto }).where(eq(chatTaskState.chatId, chatId));
}

/** M5 D2: the rolling summary of the chat whose task ran `runId` (null: no row, or no summary yet). */
export async function taskSummaryOfRun(tx: Tx, runId: string): Promise<{ chatId: string; summary: string | null } | null> {
  const [r] = await tx.select({ chatId: chatTaskState.chatId, summary: chatTaskState.summary }).from(chatTaskState)
    .where(eq(chatTaskState.runId, runId)).limit(1);
  return r ?? null;
}

/** M5 D2: writes the chat's rolling summary (the caller built it from outcome lines: intents only, never a value). */
export async function putTaskSummary(tx: Tx, chatId: string, summary: string): Promise<void> {
  await tx.update(chatTaskState).set({ summary: summary.slice(0, 1200), updatedAt: sql`now()` }).where(eq(chatTaskState.chatId, chatId));
}

/**
 * M6 E4: the chat a run belongs to (the chat whose task started it; RLS: the caller's own), or null (a run started
 * outside a chat). Run cards go there, never to whichever chat is newest, so two chats never mix.
 */
export async function chatOfRun(tx: Tx, runId: string): Promise<string | null> {
  // CORE2-5: the run's own chat (runs.chat_id, 0021) first; older runs have none and go by the chat task links.
  const [own] = await tx.select({ chatId: runs.chatId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (own?.chatId) return own.chatId;
  // M12 J7: a parked run still belongs to its chat (its task row now names the side task's run).
  const [r] = await tx.select({ chatId: chatTaskState.chatId }).from(chatTaskState)
    .where(or(eq(chatTaskState.runId, runId), eq(chatTaskState.parkedRunId, runId))).limit(1);
  return r?.chatId ?? null;
}
