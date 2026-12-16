/**
 * Credits: the estimate service (credits plan, "Estimate service"). For the chat-start card (phase 3, both modes) and the
 * hold at a run's start. The math is packages/shared credits.ts `estimateFrom`; this file reads what it needs, under RLS
 * (the caller's own runs only): the price book and, for a saved skill, its own past runs.
 */
import { aiUsage, and, desc, eq, inArray, priceBook, runs, runSteps, skills, sql, type Tx } from "@orchesh/db";
import { aiCredits, estimateFrom, type Estimate, type PriceRow, type RunWhere } from "@orchesh/shared";
import { isGovHost } from "@/lib/gov";

/** Past runs of a skill that the estimate reads (the newest, done ones). */
export const HISTORY_RUNS = 10;

/** The whole price book (a few dozen rows; global, read by the app role). */
export async function loadPriceBook(tx: Tx): Promise<PriceRow[]> {
  const rows = await tx.select({ resource: priceBook.resource, unit: priceBook.unit, usdPerUnit: priceBook.usdPerUnit, validFrom: priceBook.validFrom }).from(priceBook);
  return rows;
}

/**
 * A saved skill's own past: the AI credits (at list price, whatever key paid) of its newest done runs and their median
 * step count. `skillId` is a skill version (runs.skill_id); every version of the same saved skill counts.
 */
export async function skillHistory(tx: Tx, o: { skillId?: string | null; subagentId?: string | null }, book: readonly PriceRow[]): Promise<{ credits: number[]; steps?: number }> {
  let subagentId = o.subagentId ?? null;
  if (!subagentId && o.skillId) {
    const [s] = await tx.select({ subagentId: skills.subagentId }).from(skills).where(eq(skills.id, o.skillId)).limit(1);
    subagentId = s?.subagentId ?? null;
  }
  if (!subagentId) return { credits: [] };
  const past = await tx.select({ id: runs.id }).from(runs)
    .innerJoin(skills, eq(skills.id, runs.skillId))
    .where(and(eq(skills.subagentId, subagentId), eq(runs.status, "done")))
    .orderBy(desc(runs.endedAt)).limit(HISTORY_RUNS);
  if (!past.length) return { credits: [] };
  const ids = past.map((r) => r.id);
  const usage = await tx.select({ runId: aiUsage.runId, model: aiUsage.model, inputT: aiUsage.inputT, outputT: aiUsage.outputT, cacheReadT: aiUsage.cacheReadT, cacheWriteT: aiUsage.cacheWriteT, createdAt: aiUsage.createdAt })
    .from(aiUsage).where(inArray(aiUsage.runId, ids));
  const credits = ids.map((id) => aiCredits(usage.filter((u) => u.runId === id), book));
  const counts = await tx.select({ runId: runSteps.runId, n: sql<number>`count(*)::int`.mapWith(Number) }).from(runSteps)
    .where(inArray(runSteps.runId, ids)).groupBy(runSteps.runId);
  const ns = counts.map((c) => c.n).filter((n) => n > 0).sort((a, b) => a - b);
  return { credits, ...(ns.length ? { steps: ns[Math.floor(ns.length / 2)]! } : {}) };
}

export type EstimateInput = {
  /** A routed saved skill (a version id, as runs.skill_id) or its saved skill (subagent) id. */
  skillId?: string | null;
  subagentId?: string | null;
  /** A new task's plan: its step count. */
  planSteps?: number;
  /** The task's site (a government portal is a portal task). */
  host?: string | null;
  where: RunWhere;
  /** D1: false = the user's own AI key (BYOK): the AI part is 0. Default true (the full cost, for a quote). */
  aiBilled?: boolean;
  now?: Date;
};

/** estimateCredits({skillId?, planSteps?, host?, where}) -> {low, high, likely} (+ basis and class), in credits. */
export async function estimateCredits(tx: Tx, o: EstimateInput, book?: readonly PriceRow[]): Promise<Estimate> {
  const prices = book ?? await loadPriceBook(tx);
  const now = o.now ?? new Date();
  const hist = o.skillId || o.subagentId ? await skillHistory(tx, o, prices) : { credits: [] as number[] };
  const steps = o.planSteps !== undefined && o.planSteps > 0 ? o.planSteps : hist.steps;
  return estimateFrom({
    history: hist.credits, ...(steps !== undefined ? { steps } : {}), portalHost: !!o.host && isGovHost(o.host),
    where: o.where, aiBilled: o.aiBilled ?? true, book: prices, at: now,
  });
}
