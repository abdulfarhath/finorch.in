"use client";

import { STATE_TERMS as T } from "@orchesh/shared";
import { ListError } from "@/components/states";

/** A signed-in page failed to render: say so inside the shell and offer a retry. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ListError what={T.thisPage} onRetry={reset} />;
}
