/**
 * D-startcard2 (0046, SHORTCUTS 413 closed): the start the chat-start card holds until its press, in the database. One per
 * chat (a newer card replaces it), 30 min, taken once by ONE UPDATE (a second press, an older card or a lapsed hold takes
 * nothing). A refused start rolls back with its transaction, so the hold stays for another press. RLS owner_only on user_id;
 * every query names the user too.
 */
import { and, eq, gt, gte, isNull, lt, or } from "drizzle-orm";
import type { Tx } from "./client.ts";
import { startHolds } from "./schema.ts";

/** How long the card's held start waits for its press. */
export const START_HOLD_MS = 30 * 60_000;

/** Hold `start` for the card `messageId` in `chatId` (a newer card replaces the chat's old hold; this user's lapsed holds go). */
export async function holdStartAt(tx: Tx, o: { userId: string; chatId: string; messageId: string; start: unknown; now?: Date }): Promise<void> {
  const now = o.now ?? new Date();
  await tx.delete(startHolds).where(and(eq(startHolds.userId, o.userId), or(eq(startHolds.chatId, o.chatId), lt(startHolds.expiresAt, now))));
  await tx.insert(startHolds).values({
    userId: o.userId, chatId: o.chatId, messageId: o.messageId, start: o.start, heldAt: now, expiresAt: new Date(now.getTime() + START_HOLD_MS),
  });
}

/** The brain's plan for the open hold of `chatId` posted at or after `since` (only the card this order posted, never an older one). */
export async function setHoldPlan(tx: Tx, o: { userId: string; chatId: string; plan: readonly string[] | undefined; since: Date }): Promise<void> {
  if (!o.plan?.length) return;
  await tx.update(startHolds).set({ plan: o.plan.slice(0, 8) })
    .where(and(eq(startHolds.userId, o.userId), eq(startHolds.chatId, o.chatId), gte(startHolds.heldAt, o.since), isNull(startHolds.takenAt)));
}

/** Take the start held for the card `messageId`, once (one UPDATE: a second press, an older card or a lapsed hold: null). */
export async function takeHeldStartAt(tx: Tx, o: { userId: string; chatId: string; messageId: string; now?: Date }): Promise<{ start: unknown; plan?: string[] } | null> {
  const now = o.now ?? new Date();
  const [r] = await tx.update(startHolds).set({ takenAt: now })
    .where(and(eq(startHolds.userId, o.userId), eq(startHolds.chatId, o.chatId), eq(startHolds.messageId, o.messageId), isNull(startHolds.takenAt), gt(startHolds.expiresAt, now)))
    .returning({ start: startHolds.start, plan: startHolds.plan });
  if (!r) return null;
  return { start: r.start, ...(r.plan?.length ? { plan: r.plan } : {}) };
}

/** An open hold (not taken, not lapsed) posted at or after `since` waits in `chatId`. */
export async function holdWaitsSince(tx: Tx, o: { userId: string; chatId: string; since: Date; now?: Date }): Promise<boolean> {
  const [r] = await tx.select({ id: startHolds.id }).from(startHolds)
    .where(and(eq(startHolds.userId, o.userId), eq(startHolds.chatId, o.chatId), gte(startHolds.heldAt, o.since), isNull(startHolds.takenAt), gt(startHolds.expiresAt, o.now ?? new Date())))
    .limit(1);
  return !!r;
}

/** D-startcard3: the open hold of `chatId` (its card's message id), or null: a typed answer reads it as the card's answer. */
export async function openHoldOf(tx: Tx, o: { userId: string; chatId: string; now?: Date }): Promise<{ messageId: string } | null> {
  const [r] = await tx.select({ messageId: startHolds.messageId }).from(startHolds)
    .where(and(eq(startHolds.userId, o.userId), eq(startHolds.chatId, o.chatId), isNull(startHolds.takenAt), gt(startHolds.expiresAt, o.now ?? new Date())))
    .limit(1);
  return r ?? null;
}

/** A new chat (or a stop before the start) closes the chat: its hold goes; a later press says closed. */
export async function dropHoldOf(tx: Tx, o: { userId: string; chatId: string }): Promise<void> {
  await tx.delete(startHolds).where(and(eq(startHolds.userId, o.userId), eq(startHolds.chatId, o.chatId)));
}
