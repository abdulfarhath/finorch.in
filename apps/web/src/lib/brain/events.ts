/**
 * M10 I8: the brain speaks on run events that need words (stuck, needs a value, hand-off, done, failed): ONE small
 * call per event, one sentence below the card the run loop already posted (that card keeps its buttons). Routine step
 * progress stays code-only (no AI). Never throws into the run loop: a failed call adds nothing (the card says it all).
 *
 * Call sites (after the card's own tx committed): engine/training.ts askFor (value), openTrainingGate (gate),
 * humanStep (stuck), finish (done / failed), pauseWith (failed); engine/loop.ts the replay your_turn (gate),
 * missing_data (value), result (done) and paused error (failed) cards. Use `brainEventLater(userId, runId, kind)`
 * there: it opens its own tx so the model call never holds the loop's run lock.
 */
import { chatOfRun, eq, runs, withUser, type Tx } from "@orchesh/db";
import { appDb } from "../db";
import { appendCard, textCard } from "../orchestrator-chat";
import { brainOn, brainSentence, modelThink, type Think } from "./brain";
import type { BrainEventKind } from "./context";
import { loadBrainFacts } from "./load";

/** One sentence per run + kind within this window (a gate re-sent after a reconnect, a repeated stuck card). */
const QUIET_MS = 60_000;
const g = globalThis as unknown as { orcheshBrainEvents?: Map<string, number> };
const lastSaid = (g.orcheshBrainEvents ??= new Map());

/**
 * Posts the brain's one sentence for `kind` in the run's chat (text card, `by: "ai"`). False: the flag is off, the run
 * has no chat, the same event (+ `tag`: the gate kind, the step) was said just now, or the model gave no answer.
 * `think` is for tests.
 */
export async function brainEvent(tx: Tx, runId: string, kind: BrainEventKind, o: { tag?: string; think?: Think } = {}): Promise<boolean> {
  if (!brainOn()) return false;
  const key = `${runId}|${kind}|${o.tag ?? ""}`;
  const at = lastSaid.get(key) ?? 0;
  if (Date.now() - at < QUIET_MS) return false;
  const chatId = await chatOfRun(tx, runId);
  if (!chatId) return false;
  const [r] = await tx.select({ userId: runs.userId, sessionId: runs.sessionId }).from(runs).where(eq(runs.id, runId)).limit(1);
  if (!r) return false;
  lastSaid.set(key, Date.now());
  if (lastSaid.size > 500) for (const k of [...lastSaid.keys()].slice(0, 250)) lastSaid.delete(k);
  const loaded = await loadBrainFacts(tx, chatId);
  const s = await brainSentence({ ...loaded.facts, event: kind }, loaded.isValue, o.think ?? modelThink({ tx, userId: r.userId, sessionId: r.sessionId }));
  if (!s) return false;
  await appendCard(tx, r.userId, "assistant", textCard(s.text), { by: "ai", tok: s.tok, chatId });
  return true;
}

/** Fire and forget from the run loop: its own RLS tx as the run's user; errors are logged (ids only), never thrown. */
export function brainEventLater(userId: string, runId: string, kind: BrainEventKind, tag?: string): void {
  if (!brainOn()) return;
  void withUser(appDb(), userId, (t) => brainEvent(t, runId, kind, tag ? { tag } : {})).catch((e: unknown) => {
    console.error(`brain: event ${kind} for run ${runId} failed: ${e instanceof Error ? e.name : typeof e}`);
  });
}
