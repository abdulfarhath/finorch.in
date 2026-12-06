/**
 * M10 I8 + D-rev10: the brain's event flow, pure of DB and app paths (root `tsx --test` runs it with fake steps):
 * dedupe, read the facts (short tx), the model (own tx), post the card (short tx). The real steps are in events.ts.
 */
import { brainOn, brainSentence, type Think } from "./brain";
import type { BrainEventKind, BrainFacts, IsValue } from "./context";

/** One sentence per run + kind within this window (a gate re-sent after a reconnect, a repeated stuck card). */
const QUIET_MS = 60_000;
const g = globalThis as unknown as { orcheshBrainEvents?: Map<string, number> };
const lastSaid = (g.orcheshBrainEvents ??= new Map());

/** Pause codes that get no brain sentence: the token cap / month limit is reached, or the key failed (review bug 6). */
const NO_EVENT_PAUSES: ReadonlySet<string> = new Set(["LIMIT_REACHED", "KEY_FAILED"]);
/** True when a pause with this code may get the brain's sentence. */
export const eventAfterPause = (code: string | undefined) => !code || !NO_EVENT_PAUSES.has(code);

/** What the first short tx reads for an event. */
export type EventFacts = { userId: string; sessionId: string; chatId: string; mode: string; facts: BrainFacts; isValue: IsValue };

/** The three steps of an event, each with its own short tx (fakes in tests). */
export interface EventSteps {
  /** One short tx: the run's chat and the brain's facts. null: no such run or no chat. */
  read(): Promise<EventFacts | null>;
  /** The model for this run (its own tx inside call()). */
  think(f: EventFacts): Think;
  /** A second short tx: the sentence as a text card `by: "ai"`. */
  post(f: EventFacts, text: string, tok: number): Promise<void>;
}

/**
 * Posts the brain's one sentence for `kind` in the run's chat. False: the flag is off, the same event (+ `tag`: the
 * gate kind, the step) was said just now, the run has no chat, or the model gave no (safe) answer.
 */
export async function brainEventFlow(runId: string, kind: BrainEventKind, tag: string | undefined, steps: EventSteps): Promise<boolean> {
  if (!brainOn()) return false;
  const key = `${runId}|${kind}|${tag ?? ""}`;
  const at = lastSaid.get(key) ?? 0;
  if (Date.now() - at < QUIET_MS) return false;
  lastSaid.set(key, Date.now()); // before the read: two events at once give one sentence
  if (lastSaid.size > 500) for (const k of [...lastSaid.keys()].slice(0, 250)) lastSaid.delete(k);
  const f = await steps.read();
  if (!f) {
    lastSaid.delete(key);
    return false;
  }
  const s = await brainSentence({ ...f.facts, event: kind }, f.isValue, steps.think(f));
  if (!s) return false;
  await steps.post(f, s.text, s.tok);
  return true;
}

