/**
 * Review fix 6: "is this text a value of the session?" for words that go to the explorer as context (the follow-up's
 * earlier goal), the same check a chat turn gets (engine/training.ts turnTraining): bind hash (case and spaces do
 * not count) against the session's `session_values`. Hashes only: no value is decrypted, nothing is logged.
 * Use with hintHasValue (engine/hints.ts). No session row: every text counts as a value (fail closed, R2).
 */
import { bindHash, eq, sessionValues, workSessions, type Tx } from "@orchesh/db";

export async function sessionValueCheck(tx: Tx, sessionId: string): Promise<(words: string) => boolean> {
  const [s] = await tx.select({ salt: workSessions.bindSalt }).from(workSessions).where(eq(workSessions.id, sessionId)).limit(1);
  if (!s) return () => true;
  const held = new Set((await tx.select({ h: sessionValues.bindHash }).from(sessionValues)
    .where(eq(sessionValues.sessionId, sessionId))).map((v) => v.h));
  return (words) => held.has(bindHash(s.salt, words));
}
