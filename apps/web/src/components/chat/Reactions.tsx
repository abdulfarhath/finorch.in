"use client";

/** Panel feature 2: the 👍 / 👎 of one agent message; a new 👎 makes the chat show the agent's one question. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { REACTION_TERMS } from "@orchesh/shared";
import { reactToMessage } from "@/app/(app)/chat/reactions";
import { ReactionBar, nextVote, type Vote } from "./reaction-bar";
import "./reactions.css";

export function Reactions({ messageId, vote: saved, onError }: { messageId: string; vote: Vote | null; onError: (text: string) => void }) {
  const router = useRouter();
  const [vote, setVote] = useState<Vote | null>(saved);
  const [busy, start] = useTransition();
  const press = (pressed: Vote) => {
    const v = nextVote(vote, pressed);
    if (!v) return;
    const before = vote;
    setVote(v);
    start(async () => {
      const r = await reactToMessage({ messageId, vote: v }).catch(() => ({ ok: false as const, error: REACTION_TERMS.failed }));
      if (!r.ok) {
        setVote(before);
        onError(r.error);
        return;
      }
      if (r.asked) router.refresh();
    });
  };
  return <ReactionBar vote={vote} busy={busy} onVote={press} />;
}
