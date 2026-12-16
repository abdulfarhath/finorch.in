/**
 * Credits: the run meter (credits plan, "Metering flow"). Hooks in packages/db runs.ts (setRunMeter) and ai-proxy
 * (setCreditCheck), set once by ./register.ts:
 *   start (createRun)   RESERVE ceil(1.5 x estimate), at most the user's "stop a task above" setting; a balance that does
 *                       not cover the hold refuses the start (NoCreditsError, code NO_CREDITS, plain words).
 *   run (each capped AI call of the run)  METER what it used; at 90% of the hold the call is refused (cap_credits) and the
 *                       run waits at a SETUP gate with cause ~setup:credits ("needs ~N more credits. Go on?").
 *   done on that wait   the hold grows by half (extendBy) if the balance covers it, else the gate stays open.
 *   final status        CHARGE what it used (never above the hold), RELEASE the hold, REFUND by D5. Idempotent.
 * Behind the flag FINORCH_CREDITS (default OFF: nothing is reserved and no call is checked, so nothing changes). A run
 * that was metered at start is still settled at its end (its hold is always released), whatever the flag says later.
 * D1: the user's own AI key (BYOK) = 0 AI credits; FINORCH_PLATFORM_KEY absent = everyone is BYOK. The key's value is
 * never read here beyond "is it set", and never logged.
 */
import { aiUsage, apiKeys, and, eq, inArray, isNotNull, isNull, NoCreditsError, runs, runSteps, sql, users, type RunMeter, type Tx } from "@orchesh/db";
import type { CreditVerdict } from "@orchesh/ai-proxy";
import {
  canStart, creditsMode, endCause, extendBy, LEDGER_KEY, needsAsk, reserveFor, RUN_CREDITS_TERMS, runUse, settle, stopAboveOf,
  type BrowserUse, type Estimate, type PriceRow, type RunWhere, type Settlement,
} from "@orchesh/shared";
import { CREDITS_SETUP_STEP } from "@/lib/engine/wait-kind";
import { estimateCredits, loadPriceBook } from "./estimate";
import { balance, runHold, writeLedger } from "./ledger";

/** FINORCH_CREDITS: on / 1 / true = metering on. Anything else (unset included) = off. Read at each start. */
export const creditsOn = (raw: string | undefined = process.env.FINORCH_CREDITS): boolean => /^(on|1|true)$/i.test(raw?.trim() ?? "");

/** D1: FINORCH's own AI key is set up (only whether it is set; the value is never read here). */
export const platformKeyOn = (raw: string | undefined = process.env.FINORCH_PLATFORM_KEY): boolean => !!raw?.trim();

/** Runs the app knows ended by FINORCH's fault (a crash, a live browser's spot stop): D5 refunds them in full. */
const fg = globalThis as unknown as { orcheshOurFault?: Set<string> };
const ourFaults = (fg.orcheshOurFault ??= new Set());
/** Marks a run as ended by FINORCH's fault (call before its final status). */
export const markOurFault = (runId: string): void => { ourFaults.add(runId); };

/** The user has an AI key of their own (any provider, main or spare): BYOK. */
async function ownKey(tx: Tx, userId: string): Promise<boolean> {
  const [k] = await tx.select({ id: apiKeys.id }).from(apiKeys).where(and(eq(apiKeys.userId, userId), inArray(apiKeys.status, ["active", "spare"]))).limit(1);
  return !!k;
}

// shortcut: a run's live-browser use is not read yet (runs.where / browser_ms / stream_bytes come with the cloud-browser branch); every run is metered as the user's own Chrome — upgrade: read runs.where, browser_ms, stream_bytes after that merge
/**
 * The run's live-browser use (D-cloudrun1/5 columns): a run that ran in the FINORCH live browser (`where` = server, or any
 * metered browser time) pays the start and its minutes; a run in the user's own Chrome pays no browser credits.
 */
async function browserUseOf(tx: Tx, runId: string): Promise<BrowserUse> {
  const [r] = await tx.select({ where: runs.where, ms: runs.browserMs, bytes: runs.streamBytes }).from(runs).where(eq(runs.id, runId)).limit(1);
  const ms = Number(r?.ms ?? 0);
  return { live: r?.where === "server" || ms > 0, ms, streamBytes: Number(r?.bytes ?? 0) };
}

const usageOf = (tx: Tx, runId: string) =>
  tx.select({ model: aiUsage.model, inputT: aiUsage.inputT, outputT: aiUsage.outputT, cacheReadT: aiUsage.cacheReadT, cacheWriteT: aiUsage.cacheWriteT, createdAt: aiUsage.createdAt })
    .from(aiUsage).where(eq(aiUsage.runId, runId)).orderBy(aiUsage.createdAt);

/** What a metered run used so far (credits, split AI / browser). */
async function usedBy(tx: Tx, run: { id: string; creditsMode: "byok" | "platform" }, now: Date, book?: readonly PriceRow[]) {
  const prices = book ?? await loadPriceBook(tx);
  const usage = await usageOf(tx, run.id);
  return { use: runUse({ mode: run.creditsMode, usage, browser: await browserUseOf(tx, run.id), book: prices, at: now }), usage };
}

/**
 * The hold a run would take at start, for a place: the estimate (as the hold reads it: the skill's own past, else the task class)
 * and ceil(1.5 x likely) capped at the user's "stop a task above". The start (reserveAtStart) and the chat-start card (D-startcard1)
 * both call this, so the card never offers a place whose hold the balance does not cover.
 */
export async function holdQuote(
  tx: Tx, o: { userId: string; skillId?: string | null; subagentId?: string | null; where: RunWhere }, now = new Date(), book?: readonly PriceRow[],
): Promise<{ est: Estimate; hold: number; mode: "byok" | "platform" }> {
  const mode = creditsMode({ platformKeyOn: platformKeyOn(), ownKey: await ownKey(tx, o.userId) });
  const prices = book ?? await loadPriceBook(tx);
  const est = await estimateCredits(tx, { skillId: o.skillId ?? null, subagentId: o.subagentId ?? null, where: o.where, aiBilled: mode === "platform", now }, prices);
  const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, o.userId)).limit(1);
  return { est, hold: reserveFor(est.likely, stopAboveOf(u?.settings.creditStopAbove)), mode };
}

/** Start: the hold. No-op when the flag is off (the run is not metered: credits_mode stays null). */
async function reserveAtStart(tx: Tx, run: { id: string; userId: string; skillId: string | null }, now = new Date()): Promise<void> {
  if (!creditsOn()) return;
  await settleMissed(tx, run.userId, now); // a hold a missed settle kept is released before the balance is read
  const [placed] = await tx.select({ where: runs.where }).from(runs).where(eq(runs.id, run.id)).limit(1);
  const { est, hold, mode } = await holdQuote(tx, { userId: run.userId, skillId: run.skillId, where: placed?.where === "server" ? "server" : "local" }, now);
  const { total } = await balance(tx, run.userId, now);
  if (!canStart(total, hold)) throw new NoCreditsError(RUN_CREDITS_TERMS.noStart(hold, total), hold, total);
  await writeLedger(tx, run.userId, [{ kind: "reserve", amount: -hold, idempotencyKey: LEDGER_KEY.reserve(run.id, 1), runId: run.id, note: `set aside at start (estimate ${est.likely})` }]);
  await tx.update(runs).set({ creditsMode: mode, creditsReserved: hold }).where(eq(runs.id, run.id));
}

/** ai-proxy's run check: the 90% ask, and whether the hold replaces the token run cap (a platform-key run). */
export async function creditCheck(tx: Tx, runId: string, now = new Date()): Promise<CreditVerdict> {
  if (!creditsOn()) return {}; // flag off: today's caps only (a run metered earlier is still settled at its end)
  const [run] = await tx.select({ id: runs.id, creditsMode: runs.creditsMode, creditsReserved: runs.creditsReserved }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run?.creditsMode) return {};
  const metered = { ...run, creditsMode: run.creditsMode };
  const { use } = await usedBy(tx, metered, now);
  const replacesRunCap = run.creditsMode === "platform";
  if (needsAsk(use.total, run.creditsReserved)) return { ask: RUN_CREDITS_TERMS.ask(use.total, run.creditsReserved, extendBy(run.creditsReserved)), replacesRunCap };
  return { replacesRunCap };
}

/** Done on the 90% ask: set more aside (half the hold so far). A balance that does not cover it keeps the gate open. */
async function goOn(tx: Tx, run: { id: string; userId: string; creditsMode: string | null; creditsReserved: number }, gate: { kind: string; stepId: string | null }, now = new Date()): Promise<void> {
  if (gate.kind !== "SETUP" || gate.stepId !== CREDITS_SETUP_STEP || !run.creditsMode) return;
  const more = extendBy(run.creditsReserved);
  const { total } = await balance(tx, run.userId, now);
  if (total < more) throw new NoCreditsError(RUN_CREDITS_TERMS.noMore(more, total), more, total);
  const { reserves } = await runHold(tx, run.id);
  const wrote = await writeLedger(tx, run.userId, [{ kind: "reserve", amount: -more, idempotencyKey: LEDGER_KEY.reserve(run.id, reserves + 1), runId: run.id, note: "set aside to go on (asked at 90%)" }]);
  if (wrote) await tx.update(runs).set({ creditsReserved: sql`${runs.creditsReserved} + ${more}` }).where(eq(runs.id, run.id));
}

/**
 * A metered run at its final status: charge, release, refund (D5), and runs.credits_charged = the net. Idempotent: a run
 * already charged, not metered, or not final is left alone; every ledger line has its own key. null = nothing to do.
 */
export async function settleRun(tx: Tx, runId: string, now = new Date()): Promise<Settlement | null> {
  const [run] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1);
  if (!run?.creditsMode || run.creditsCharged !== null || !["done", "failed", "stopped"].includes(run.status)) return null;
  // shortcut: settled once at the final status: an AI request of the run after it (the chat's reply about the result) is not charged — upgrade: charge late rows of settled runs in the monthly grant pass (a "late" charge line per run)
  const { use, usage } = await usedBy(tx, { id: run.id, creditsMode: run.creditsMode }, now);
  const [step] = await tx.select({ id: runSteps.id }).from(runSteps).where(eq(runSteps.runId, run.id)).limit(1);
  const tokens = (u: (typeof usage)[number]) => u.inputT + u.outputT + u.cacheReadT + u.cacheWriteT;
  const started = run.startedAt !== null && (!!step || usage.some((u) => tokens(u) > 0));
  // D5 "AI outage": a run that failed on an AI request with no answer (its last request logged 0 tokens).
  const last = usage[usage.length - 1];
  const aiOutage = run.status === "failed" && !!last && tokens(last) === 0;
  const cause = endCause({ status: run.status as "done" | "failed" | "stopped", runMode: run.mode, started, ourFault: ourFaults.has(run.id) || aiOutage });
  const s = settle({ reserved: run.creditsReserved, ai: use.ai, browser: use.browser, cause });
  const hold = await runHold(tx, run.id);
  await writeLedger(tx, run.userId, [
    { kind: "release", amount: hold.open, idempotencyKey: LEDGER_KEY.release(run.id), runId: run.id, note: "hold returned at the end" },
    { kind: "charge", amount: -s.charge, idempotencyKey: LEDGER_KEY.charge(run.id), runId: run.id, note: `used (AI ${use.ai}, browser ${use.browser})` },
    { kind: "refund", amount: s.refund, idempotencyKey: LEDGER_KEY.refund(run.id), runId: run.id, note: `refund: ${cause.replace(/_/g, " ")}` },
  ]);
  await tx.update(runs).set({ creditsCharged: s.net }).where(and(eq(runs.id, run.id), isNull(runs.creditsCharged)));
  ourFaults.delete(run.id);
  return s;
}

/** Metered runs that reached a final status without a settle (a failed savepoint): settle them now (at most 20). */
export async function settleMissed(tx: Tx, userId: string, now = new Date()): Promise<number> {
  const open = await tx.select({ id: runs.id }).from(runs)
    .where(and(eq(runs.userId, userId), isNotNull(runs.creditsMode), isNull(runs.creditsCharged), inArray(runs.status, ["done", "failed", "stopped"]))).limit(20);
  let n = 0;
  for (const r of open) if (await settleRun(tx, r.id, now)) n++;
  return n;
}

/** The hooks packages/db calls (see RunMeter). */
export const runMeter: RunMeter = {
  created: (tx, run) => reserveAtStart(tx, run),
  ended: async (tx, run) => { await settleRun(tx, run.id); },
  gateClosing: (tx, run, gate) => goOn(tx, run, gate),
};
