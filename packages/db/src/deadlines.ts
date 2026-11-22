/**
 * Run deadlines (docs/10 §2) and the data side of in-app reminders (A-12). The reminder job itself is B9.1:
 * it calls dueReminders, shows each row in the app, then markReminded — all in one transaction.
 * Every function runs inside the caller's transaction.
 */
import { and, asc, eq, gte, inArray, isNull, lt, lte, or } from "drizzle-orm";
import { zGateKind, type HandoverKind } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { RunError } from "./runs.ts";
import { deadlines, runs } from "./schema.ts";

export const DEADLINE_KINDS = ["gsk_15d"] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 5.5 * 3_600_000;
/** GST REG-01: the GSK biometric visit must happen within 15 days (docs/04 §6). */
export const GSK_DAYS = 15;
/** The reminder job reminds once a day from this many days before the due date. */
export const REMIND_WITHIN_DAYS = 3;

// shortcut: idempotency per (run, kind) is in code (run row lock + check), no unique index on deadlines (run_id, kind) — upgrade: add unique(run_id, kind) in a migration
/** Adds a deadline to a run. Idempotent per (run, kind): the run row is locked, an existing row is returned. */
export async function addDeadline(tx: Tx, d: { runId: string; kind: DeadlineKind; dueAt: Date }) {
  const [run] = await tx.select({ userId: runs.userId }).from(runs).where(eq(runs.id, d.runId)).for("update");
  if (!run) throw new RunError("not_found", "Run not found.");
  const [have] = await tx.select().from(deadlines)
    .where(and(eq(deadlines.runId, d.runId), eq(deadlines.kind, d.kind))).limit(1);
  if (have) return have;
  const [row] = await tx.insert(deadlines)
    .values({ userId: run.userId, runId: d.runId, kind: d.kind, dueAt: d.dueAt }).returning();
  return row!;
}

/**
 * The outer loop (B4.3) calls this whenever a gate opens. A GSK gate means the applicant chose the biometric visit
 * after submit (docs/04 §6), so the 15-day clock starts at the gate's opened_at. Any other gate → null.
 */
export function gskDeadlineFor(tx: Tx, run: { id: string }, gate: { kind: HandoverKind; openedAt: Date }) {
  if (gate.kind !== zGateKind.enum.GSK) return Promise.resolve(null);
  return addDeadline(tx, { runId: run.id, kind: "gsk_15d", dueAt: new Date(gate.openedAt.getTime() + GSK_DAYS * DAY_MS) });
}

/** Start of `now`'s day in India (IST, no DST). */
const istDayStart = (now: Date) =>
  new Date(Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS);

/**
 * Deadlines due within `withinDays` (and up to one day overdue) that were not reminded today (IST),
 * on runs of any status (the GSK visit comes after submit, when the run is done). Rows are locked (SKIP LOCKED), so two job ticks never remind the same row twice.
 */
export async function dueReminders(tx: Tx, now: Date, withinDays = REMIND_WITHIN_DAYS) {
  return tx.select({
    id: deadlines.id, userId: deadlines.userId, runId: deadlines.runId, kind: deadlines.kind, dueAt: deadlines.dueAt,
  })
    .from(deadlines)
    .innerJoin(runs, eq(runs.id, deadlines.runId))
    .where(and(
      lte(deadlines.dueAt, new Date(now.getTime() + withinDays * DAY_MS)),
      gte(deadlines.dueAt, new Date(now.getTime() - DAY_MS)),
      or(isNull(deadlines.remindedAt), lt(deadlines.remindedAt, istDayStart(now))),
    ))
    .orderBy(asc(deadlines.dueAt))
    .for("update", { of: deadlines, skipLocked: true });
}

export async function markReminded(tx: Tx, ids: string[], now: Date) {
  if (ids.length === 0) return;
  await tx.update(deadlines).set({ remindedAt: now }).where(inArray(deadlines.id, ids));
}
