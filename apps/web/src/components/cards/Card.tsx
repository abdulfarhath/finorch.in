"use client";

import { zCard } from "@orchesh/shared";
import type { OnAction } from "./actions";
import { AgentSuggestCard } from "./AgentSuggestCard";
import { ErrorCard } from "./ErrorCard";
import { FieldReviewCard } from "./FieldReviewCard";
import { MissingDataCard } from "./MissingDataCard";
import { ResultCard } from "./ResultCard";
import { RuleConfirmCard } from "./RuleConfirmCard";
import { zChatCard } from "./schema";
import { TextCard, UnreadableCard } from "./TextCard";
import { YourTurnCard } from "./YourTurnCard";

const C = zCard.enum;

/**
 * Renders one chat card. `card` is untrusted JSON (AI output or a stored message), so it is validated
 * here; anything invalid shows a neutral line, never raw JSON (R13).
 */
export function ChatCard({ card, onAction }: { card: unknown; onAction: OnAction }) {
  const parsed = zChatCard.safeParse(card);
  if (!parsed.success) return <UnreadableCard />;
  const c = parsed.data;
  switch (c.card) {
    case C.your_turn:
      return <YourTurnCard card={c} onAction={onAction} />;
    case C.field_review:
      return <FieldReviewCard card={c} onAction={onAction} />;
    case C.missing_data:
      return <MissingDataCard card={c} onAction={onAction} />;
    case C.result:
      return <ResultCard card={c} onAction={onAction} />;
    case C.error:
      return <ErrorCard card={c} onAction={onAction} />;
    case C.rule_confirm:
      return <RuleConfirmCard card={c} onAction={onAction} />;
    case C.agent_suggest:
      return <AgentSuggestCard card={c} onAction={onAction} />;
    case C.text:
      return <TextCard card={c} />;
    default:
      return c satisfies never;
  }
}
