"use client";

import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Error state for the Teach pages (docs/09 U9). No error details: they may hold internals. */
export default function TeachError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 p-6">
      <p className="flex items-center gap-1.5 text-sm text-red">
        <CircleAlert aria-hidden className="size-4" />
        Error: this Teach page could not be loaded.
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
