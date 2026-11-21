import { CircleCheck, CircleX, Clock, Hand, OctagonX, ShieldCheck, TriangleAlert, type LucideIcon } from "lucide-react";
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

export const KEY_STATUS: Record<string, React.ComponentProps<typeof Status>> = {
  active: { icon: CircleCheck, word: "Working", tone: "green" },
  invalid: { icon: CircleX, word: "Not accepted", tone: "red" },
};

export const DEVICE_STATUS = {
  active: { icon: CircleCheck, word: "Active", tone: "green" },
  revoked: { icon: CircleX, word: "Revoked", tone: "red" },
  expired: { icon: Clock, word: "Expired", tone: "dim" },
} satisfies Record<string, React.ComponentProps<typeof Status>>;

export const VERDICT = {
  allow: { icon: ShieldCheck, word: "Allow", tone: "green" },
  human: { icon: Hand, word: "You do it", tone: "amber" },
  stop: { icon: OctagonX, word: "Stop", tone: "red" },
} satisfies Record<RuleVerdict, React.ComponentProps<typeof Status>>;

export const REVIEW_NEEDED: React.ComponentProps<typeof Status> = { icon: TriangleAlert, word: "Review needed", tone: "amber" };
