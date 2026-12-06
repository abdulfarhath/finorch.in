/**
 * M10 I8: the brain speaks on run events that need words (stuck, needs a value, hand-off, done, failed): ONE small
 * call per event, one sentence below the card the run loop already posted (that card keeps its buttons). Routine step
 * progress stays code-only (no AI). Never throws into the run loop: a failed call adds nothing (the card says it all).
 *
 * Call sites (after the card's own tx committed): engine/training.ts askFor (value), openTrainingGate (gate),
 * humanStep (stuck), finish (done / failed), pauseWith (failed); engine/loop.ts the replay your_turn (gate),
 * missing_data (value), result (done) and paused error (failed) cards. Use `brainEventLater(userId, runId, kind)`
 * there. D-rev10: facts are read in one short tx, the model call has its own tx (call() needs one for the caps and
 * the ai_usage row; the run's `runId` is in it, so the run's token cap counts it), the card goes in a second short
 * tx. A pause for a token limit or a missing key gets no sentence (it would spend or fail one more call).
 */
import { AiError } from "@orchesh/ai-proxy";
import { chatOfRun, eq, runs, withUser, type Tx } from "@orchesh/db";
import { appDb } from "../db";
import { later } from "../later";
import { runTokenCap } from "../engine/explorer";
import { appendCard, textCard } from "../orchestrator-chat";
import { brainOn, modelThink } from "./brain";
import type { BrainEventKind } from "./context";
import { brainEventFlow, eventAfterPause, type EventSteps } from "./event-flow";
import { loadBrainFacts } from "./load";

export { brainEventFlow, eventAfterPause, type EventSteps } from "./event-flow";

/** The real steps: each DB part is its own RLS tx as the run's user, so no tx waits on the model's answer. */
function realSteps(userId: string, runId: string): EventSteps {
  const db = <T>(fn: (tx: Tx) => Promise<T>) => withUser(appDb(), userId, fn);
  return {
    read: () => db(async (tx) => {
      const chatId = await chatOfRun(tx, runId);
      if (!chatId) return null;
      const [r] = await tx.select({ sessionId: runs.sessionId, mode: runs.mode }).from(runs).where(eq(runs.id, runId)).limit(1);
      if (!r) return null;
      const loaded = await loadBrainFacts(tx, chatId);
      return { userId, sessionId: r.sessionId, chatId, mode: r.mode, facts: loaded.facts, isValue: loaded.isValue };
    }),
    think: (f) => async (vars, allowed) => {
      // An AiError is caught inside the tx so it commits: the failed request's ai_usage row is kept (call.ts note).
      const r = await db(async (tx) => {
        const cap = f.mode === "training" ? await runTokenCap(tx, userId) : undefined;
        try {
          return { ok: await modelThink({ tx, userId, runId, sessionId: f.sessionId, ...(cap ? { runTokenCap: cap } : {}) })(vars, allowed) };
        } catch (e) {
          if (e instanceof AiError) return { err: e };
          throw e;
        }
      });
      if ("err" in r) throw r.err;
      return r.ok;
    },
    post: (f, text, tok) => db(async (tx) => {
      await appendCard(tx, userId, "assistant", textCard(text), { by: "ai", tok, chatId: f.chatId });
    }),
  };
}

/**
 * Fire and forget from the run loop; errors are logged (ids only), never thrown. `o.pause`: the code of the pause
 * that posted the card (a token limit or key pause gets no sentence).
 */
export function brainEventLater(userId: string, runId: string, kind: BrainEventKind, tag?: string, o: { pause?: string } = {}): void {
  if (!brainOn() || !eventAfterPause(o.pause)) return;
  later(`brain event ${kind}`, () => brainEventFlow(runId, kind, tag, realSteps(userId, runId)).catch((e: unknown) => {
    console.error(`brain: event ${kind} for run ${runId} failed: ${e instanceof Error ? e.name : typeof e}`);
  }));
}
