"use client";

import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Error state for the queue (docs/09 U9). No error details are shown; they may hold internals. */
export default function QueueError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-start gap-3 p-6">
      <p className="flex items-center gap-1.5 text-sm text-red">
        <CircleAlert aria-hidden className="size-4" />
        Error: the queue could not be loaded.
      </p>
      <Button onClick={reset}>Try again</Button>
    </div>
  );
}
