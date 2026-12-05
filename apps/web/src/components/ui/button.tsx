import * as React from "react";
import { Slot } from "radix-ui";
import { cn } from "@/lib/utils";

/** Hallmark buttons (.btn, hallmark.css + screens.css). Same props as before, so callers keep working. */
const VARIANT = {
  primary: "btn--primary",
  secondary: "btn--secondary",
  ghost: "btn--ghost",
  danger: "btn--danger",
} as const;
const SIZE = { sm: "btn--sm", md: "", icon: "btn--sm btn--icon" } as const;

type ButtonProps = React.ComponentProps<"button"> & {
  variant?: keyof typeof VARIANT;
  size?: keyof typeof SIZE;
  asChild?: boolean;
};

export function Button({ className, variant = "secondary", size = "md", asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return <Comp className={cn("btn", VARIANT[variant], SIZE[size], className)} {...props} />;
}
