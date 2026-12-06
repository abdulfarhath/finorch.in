import { Hand, OctagonX, ShieldCheck, type LucideIcon } from "lucide-react";
import type { RuleVerdict } from "@orchesh/shared";
import { cn } from "@/lib/utils";

/** State = icon + word + colour, never colour only (docs/09 U3). */
export function Status({ icon: Icon, word, tone }: { icon: LucideIcon; word: string; tone: "green" | "amber" | "red" | "dim" }) {
  const colour = { green: "text-green", amber: "text-amber", red: "text-red", dim: "text-text-dim" }[tone];
  return (
    <span className={cn("inline-flex items-center gap-1 text-sm whitespace-nowrap", colour)}>
      <Icon aria-hidden className="size-4 shrink-0" /> {word}
    </span>
  );
}

export const VERDICT = {
  allow: { icon: ShieldCheck, word: "Allow", tone: "green" },
  human: { icon: Hand, word: "You do it", tone: "amber" },
  stop: { icon: OctagonX, word: "Stop", tone: "red" },
} satisfies Record<RuleVerdict, React.ComponentProps<typeof Status>>;
