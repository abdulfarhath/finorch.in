import { Info } from "lucide-react";
import type { TextCardData } from "./schema";

/** Short answer. Also the neutral fallback when a card fails validation (never raw JSON). */
export function TextCard({ card }: { card: TextCardData }) {
  return <p className="text-sm whitespace-pre-wrap">{card.text}</p>;
}

export function UnreadableCard() {
  return (
    <p className="flex items-center gap-1.5 text-sm text-text-dim">
      <Info aria-hidden className="size-4 shrink-0" />
      This message could not be shown.
    </p>
  );
}
