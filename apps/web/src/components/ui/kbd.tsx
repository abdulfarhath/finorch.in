import * as React from "react";
import { cn } from "@/lib/utils";

/** Shortcut chip (docs/09 U11). */
export function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      className={cn(
        "inline-flex h-5 min-w-5 items-center justify-center rounded border border-border-strong bg-surface-2 px-1 font-mono text-xs text-text-dim",
        className,
      )}
      {...props}
    />
  );
}
