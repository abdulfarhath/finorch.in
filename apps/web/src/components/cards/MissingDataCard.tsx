import { CircleDashed, TriangleAlert, UserRound } from "lucide-react";
import { Status } from "@/app/(app)/settings/Status";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { MissingDataCardData } from "./schema";

/** Missing or invalid session value (R2). FX4.5 replaces this card with the `missing_data` template that saves to the session. */
export function MissingDataCard({ card, onAction }: { card: MissingDataCardData; onAction: OnAction }) {
  return (
    <CardShell
      title={`Missing data · ${card.session_title}`}
      status={{ icon: UserRound, word: "Needs you", tone: "amber" }}
      actions={
        <>
          <Button size="sm" onClick={() => onAction({ type: "continue", runId: card.run_id })}>
            Continue
          </Button>
        </>
      }
    >
      <ul className="flex flex-col gap-1 text-sm">
        {card.fields.map((f, i) => (
          <li key={i} className="flex items-center justify-between gap-3">
            <span>{f.label}</span>
            <Status
              icon={f.invalid ? TriangleAlert : CircleDashed}
              word={f.invalid ? "Invalid" : "Missing"}
              tone="amber"
            />
          </li>
        ))}
      </ul>
      <p className="text-xs text-text-dim">Add the value to the session, then continue.</p>
    </CardShell>
  );
}
