import { CircleX } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { ErrorCardData } from "./schema";

/** Failure + next action. The server picks the next action; the card only shows it. */
export function ErrorCard({ card, onAction }: { card: ErrorCardData; onAction: OnAction }) {
  const { next, run_id: runId } = card;
  return (
    <CardShell
      title="Something went wrong"
      status={{ icon: CircleX, word: "Failed", tone: "red" }}
      actions={
        (next || runId) && (
          <>
            {next && (
              <Button variant="primary" size="sm" onClick={() => onAction(next.action)}>
                {next.label}
              </Button>
            )}
            {runId && (
              <Button size="sm" onClick={() => onAction({ type: "open_run", runId })}>
                Open run
              </Button>
            )}
          </>
        )
      }
    >
      <p className="text-sm">
        {card.message}
      </p>
    </CardShell>
  );
}
