/**
 * loop 8.5: thumbs up/down on the `result` card. Call inside `withUser` (the web app: `withRequestUser`), so RLS
 * (owner_only) shows and accepts only the caller's rows. Codes only: nothing here is sent to the AI.
 */
import { eq } from "drizzle-orm";
import { zRunFeedback } from "@orchesh/shared";
import type { Tx } from "./client.ts";
import { runFeedback } from "./schema.ts";

/** Saves (or replaces) the caller's vote on one run. Throws on a payload that is not ids and codes. */
export async function saveRunFeedback(tx: Tx, userId: string, input: unknown): Promise<void> {
  const f = zRunFeedback.parse(input);
  const reason = f.vote === "down" ? (f.reason ?? null) : null;
  await tx.insert(runFeedback).values({ userId, runId: f.runId, vote: f.vote, reason })
    .onConflictDoUpdate({ target: [runFeedback.userId, runFeedback.runId], set: { vote: f.vote, reason } });
}

/** The caller's vote on one run (zero or one row). No user filter here: RLS keeps other users' rows out. */
export const listRunFeedback = (tx: Tx, runId: string) =>
  tx.select({ vote: runFeedback.vote, reason: runFeedback.reason }).from(runFeedback).where(eq(runFeedback.runId, runId));
