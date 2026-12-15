/**
 * Panel spec 4: a draft card's Send pressed with EDITED words. The edit is saved as the message value and typed again on the page
 * first; the press is held here (per run: the value name and a hash of the edited words, never the words) until the run asks to
 * send again. When the run then asks with exactly those words, no new card is posted (the pressed card stays) and the send goes ahead ONCE as the user's
 * press (takeDraftPress removes it). Words that differ (the page or the AI typed something else) get a fresh open card: nothing is
 * sent without a press of what is shown. In memory only: after a restart the user is asked again (the safe side).
 */
import { createHash } from "node:crypto";

type Held = { name: string; hash: string; pressId: string; at: number };
const held = new Map<string, Held>();
/** A held press older than this is dropped (the user may have gone on by hand). */
const HOLD_MS = 10 * 60_000;

export const wordsHash = (s: string) => createHash("sha256").update(s.trim()).digest("hex");

export function holdDraftPress(runId: string, name: string, words: string, pressId: string, now = Date.now()): void {
  held.set(runId, { name, hash: wordsHash(words), pressId, at: now });
}

/** The held press when these are the edited words for that value (once: it is removed). */
export function takeDraftPress(runId: string, name: string, words: string, now = Date.now()): Held | undefined {
  const p = held.get(runId);
  if (!p) return undefined;
  held.delete(runId);
  if (now - p.at > HOLD_MS || p.name !== name || p.hash !== wordsHash(words)) return undefined;
  return p;
}

export const dropDraftPress = (runId: string): void => void held.delete(runId);
