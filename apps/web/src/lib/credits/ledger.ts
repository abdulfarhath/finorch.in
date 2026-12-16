/**
 * Credits: the ledger (credit_ledger, 0044). Append-only: every write is an insert, idempotent on its key (a repeated
 * engine step writes nothing twice). Balance = sum(amount), read under RLS (the caller's own rows). The math is in
 * packages/shared credits.ts.
 */
import { and, creditLedger, desc, eq, inArray, plans, sql, subscriptions, uuidv7, type Tx } from "@orchesh/db";
import { balanceOf, LEDGER_KEY, monthKey, monthlyRows, type LedgerRow, type NewLedgerRow } from "@orchesh/shared";

/** Writes ledger rows; a row whose key is already there is skipped. Returns how many were written. */
export async function writeLedger(tx: Tx, userId: string, rows: readonly NewLedgerRow[]): Promise<number> {
  let n = 0;
  for (const r of rows) {
    if (r.amount === 0) continue; // a 0 line says nothing
    const out = await tx.insert(creditLedger).values({
      id: uuidv7(), userId, kind: r.kind, amount: r.amount, idempotencyKey: r.idempotencyKey,
      runId: r.runId ?? null, note: r.note?.slice(0, 200) ?? null, expiresAt: r.expiresAt ?? null,
    }).onConflictDoNothing({ target: creditLedger.idempotencyKey }).returning({ id: creditLedger.id });
    n += out.length;
  }
  return n;
}

/** Every ledger row of the user, oldest first (pots and the rollover need them all). */
export async function readLedger(tx: Tx, userId: string): Promise<LedgerRow[]> {
  const rows = await tx.select({
    kind: creditLedger.kind, amount: creditLedger.amount, createdAt: creditLedger.createdAt, runId: creditLedger.runId,
    idempotencyKey: creditLedger.idempotencyKey, note: creditLedger.note, expiresAt: creditLedger.expiresAt,
  }).from(creditLedger).where(eq(creditLedger.userId, userId)).orderBy(creditLedger.createdAt, creditLedger.id);
  return rows;
}

/** The newest ledger lines of the user, newest first (Settings > Credits, read-only). */
export function recentLedger(tx: Tx, userId: string, limit = 50) {
  return tx.select({ id: creditLedger.id, kind: creditLedger.kind, amount: creditLedger.amount, createdAt: creditLedger.createdAt, runId: creditLedger.runId })
    .from(creditLedger).where(eq(creditLedger.userId, userId)).orderBy(desc(creditLedger.createdAt), desc(creditLedger.id)).limit(limit);
}

/** The user's plan: the active subscription's, else Free (D3: no subscription is written while payments are not built). */
export async function planOf(tx: Tx, userId: string): Promise<{ id: string; name: string; credits: number; priceInr: number }> {
  const [sub] = await tx.select({ id: plans.id, name: plans.name, credits: plans.credits, priceInr: plans.priceInr })
    .from(subscriptions).innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(and(eq(subscriptions.userId, userId), eq(subscriptions.status, "active"), eq(plans.kind, "monthly"))).limit(1);
  if (sub) return sub;
  const [free] = await tx.select({ id: plans.id, name: plans.name, credits: plans.credits, priceInr: plans.priceInr }).from(plans).where(eq(plans.id, "free")).limit(1);
  return free ?? { id: "free", name: "Free", credits: 500, priceInr: 0 };
}

/** D3: this month's plan credits (with the rollover cap and expired top-ups first), once per user and UTC month. */
export async function ensureMonthly(tx: Tx, userId: string, now: Date): Promise<void> {
  const key = LEDGER_KEY.grant(userId, monthKey(now));
  const [has] = await tx.select({ id: creditLedger.id }).from(creditLedger).where(eq(creditLedger.idempotencyKey, key)).limit(1);
  if (has) return;
  const plan = await planOf(tx, userId);
  await writeLedger(tx, userId, monthlyRows({ userId, monthly: plan.credits, rows: await readLedger(tx, userId), now }));
}

/** The balance: what can be spent now (holds already off) and what open runs hold. Grants this month's credits first. */
export async function balance(tx: Tx, userId: string, now: Date): Promise<{ total: number; held: number }> {
  await ensureMonthly(tx, userId, now);
  return sums(tx, userId);
}

/** The balance as the ledger has it now, without this month's grant (a read only: the page while credits are off). */
export async function sums(tx: Tx, userId: string): Promise<{ total: number; held: number }> {
  const [sum] = await tx.select({ total: sql<number>`coalesce(sum(${creditLedger.amount}), 0)::int`.mapWith(Number) })
    .from(creditLedger).where(eq(creditLedger.userId, userId));
  const holds = await tx.select({ kind: creditLedger.kind, amount: creditLedger.amount, runId: creditLedger.runId }).from(creditLedger)
    .where(and(eq(creditLedger.userId, userId), inArray(creditLedger.kind, ["reserve", "release"])));
  return { total: sum?.total ?? 0, held: balanceOf(holds).held };
}

/** A run's open hold (its reserves not yet released) and how many reserve lines it has. */
export async function runHold(tx: Tx, runId: string): Promise<{ open: number; reserves: number }> {
  const rows = await tx.select({ kind: creditLedger.kind, amount: creditLedger.amount }).from(creditLedger)
    .where(and(eq(creditLedger.runId, runId), inArray(creditLedger.kind, ["reserve", "release"])));
  return { open: Math.max(0, -rows.reduce((s, r) => s + r.amount, 0)), reserves: rows.filter((r) => r.kind === "reserve").length };
}
