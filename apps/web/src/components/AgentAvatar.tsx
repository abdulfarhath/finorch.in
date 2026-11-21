import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Agent avatar (A-07): a coloured rounded tile with a lucide job icon. No mascot.
 * Pass `label` when the avatar stands alone; omit it when a visible name sits next to it.
 */
export function AgentAvatar({
  icon: Icon,
  color = "var(--purple-bright)",
  size = "sm",
  label,
}: {
  icon: LucideIcon;
  color?: string;
  size?: "sm" | "lg";
  label?: string;
}) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ backgroundColor: color }}
      className={cn(
        "inline-flex shrink-0 items-center justify-center text-white",
        size === "sm" ? "size-6 rounded-md [&_svg]:size-3.5" : "size-16 rounded-2xl [&_svg]:size-8",
      )}
    >
      <Icon aria-hidden />
    </span>
  );
}
