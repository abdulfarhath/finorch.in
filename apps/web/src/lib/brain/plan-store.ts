/**
 * M12 J2 (D-cc3): the DB side of the live plan (pure part: plan.ts). One `plan` card per run, found by its runId in
 * the run's chat and UPDATED IN PLACE (the chat's 5 s refresh shows the ticks). Runs in the caller's RLS tx.
 * `tickRunPlan` is called from the run loop (a step saved) and the run's end: it uses a savepoint and never throws.
 */
import { and, chatOfRun, eq, messages, sql, type Tx } from "@orchesh/db";
import { parseTemplate } from "../../components/templates/parse";
import type { PlanData } from "../../components/templates/schemas";
import { appendCard } from "../orchestrator-chat";
import { planCard, replacePlan, tickPlan, type PlanEvent, type PlanItem } from "./plan";

/** The run's plan message in its chat, or null. */
async function planOf(tx: Tx, chatId: string, runId: string): Promise<{ id: string; items: PlanItem[] } | null> {
  const [m] = await tx.select({ id: messages.id, card: messages.card }).from(messages)
    .where(and(eq(messages.chatId, chatId), sql`${messages.card}->>'t' = 'plan'`, sql`${messages.card}->'data'->>'runId' = ${runId}`))
    .limit(1);
  if (!m) return null;
  const r = parseTemplate(m.card);
  return r.ok && r.card.t === "plan" ? { id: m.id, items: (r.card.data as PlanData).items } : null;
}

async function writePlan(tx: Tx, msgId: string, runId: string, items: PlanItem[]) {
  const r = parseTemplate(planCard(runId, items));
  if (!r.ok) throw new Error("plan card failed its schema");
  await tx.update(messages).set({ card: r.card }).where(eq(messages.id, msgId));
}

/** The brain's `plan` call: a new card for the run, or the run's card with its items replaced (same words keep a tick). */
export async function putPlan(tx: Tx, userId: string, chatId: string, runId: string, texts: readonly string[]): Promise<void> {
  const old = await planOf(tx, chatId, runId);
  const items = replacePlan(old?.items ?? null, texts);
  if (old) await writePlan(tx, old.id, runId, items);
  else await appendCard(tx, userId, "assistant", planCard(runId, items), { chatId, by: "code" });
}

/** A run event on its plan (no plan card: nothing). Savepoint, never throws: a plan tick must not stop the run. */
export async function tickRunPlan(tx: Tx, runId: string, ev: PlanEvent): Promise<void> {
  try {
    await tx.transaction(async (sp) => {
      const chatId = await chatOfRun(sp, runId);
      const p = chatId ? await planOf(sp, chatId, runId) : null;
      const next = p ? tickPlan(p.items, ev) : null;
      if (p && next) await writePlan(sp, p.id, runId, next);
    });
  } catch (e) {
    console.error(`plan: tick for run ${runId} failed: ${e instanceof Error ? e.name : typeof e}`);
  }
}

// shortcut: a plan made while the run's start waits (a new site's rule card) is held in process memory until the run starts — upgrade: keep it in chat_task_state
const g = globalThis as unknown as { orcheshHeldPlans?: Map<string, { items: string[]; at: number }> };
const held = (g.orcheshHeldPlans ??= new Map());
const HELD_MS = 30 * 60_000;

/** The run's start is held (site rule card): keep the plan for this chat until the run exists. */
export function holdPlan(chatId: string, items: readonly string[]): void {
  held.set(chatId, { items: [...items], at: Date.now() });
}

/** A run of this chat just started: its held plan, if any (taken once, 30 min max). */
export async function attachHeldPlan(tx: Tx, userId: string, chatId: string, runId: string): Promise<void> {
  const h = held.get(chatId);
  if (!h) return;
  held.delete(chatId);
  if (Date.now() - h.at <= HELD_MS) await putPlan(tx, userId, chatId, runId, h.items);
}
