/**
 * Panel feature 2: 👍 / 👎 under an agent message (the view only; Reactions.tsx sends the press). A reaction is never
 * an approval: these buttons send a vote and nothing else.
 */
import { REACTION_TERMS } from "@orchesh/shared";

export type Vote = "up" | "down";

/** Which agent messages take a reaction: every agent bubble but the 👎 question itself (a run's step lines are not bubbles). */
export function takesReaction(m: { role: string; card: { t: string; data?: unknown } }): boolean {
  if (m.role !== "assistant" || m.card.t === "run_progress") return false;
  return !(m.card.t === "text" && !!(m.card.data as { feedbackAsk?: unknown } | undefined)?.feedbackAsk);
}

/** The vote after a press: the same vote again changes nothing (there is no "un-react"). null = nothing to send. */
export const nextVote = (now: Vote | null, pressed: Vote): Vote | null => (now === pressed ? null : pressed);

export function ReactionBar({ vote, busy, onVote }: { vote: Vote | null; busy: boolean; onVote: (v: Vote) => void }) {
  return (
    <span role="group" aria-label={REACTION_TERMS.group} className="msg-react">
      <button type="button" className="msg-react__btn" aria-label={REACTION_TERMS.up} title={REACTION_TERMS.up} aria-pressed={vote === "up"} disabled={busy} onClick={() => onVote("up")}>
        <span aria-hidden="true">👍</span>
      </button>
      <button type="button" className="msg-react__btn" aria-label={REACTION_TERMS.down} title={REACTION_TERMS.down} aria-pressed={vote === "down"} disabled={busy} onClick={() => onVote("down")}>
        <span aria-hidden="true">👎</span>
      </button>
    </span>
  );
}
