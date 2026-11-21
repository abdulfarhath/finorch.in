import { CircleDashed, TriangleAlert, UserRound } from "lucide-react";
import { Status } from "@/app/(app)/settings/Status";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { MissingDataCardData } from "./schema";

/** Missing or invalid profile value. The user fixes it in the client profile, never in chat (R2). */
export function MissingDataCard({ card, onAction }: { card: MissingDataCardData; onAction: OnAction }) {
  return (
    <CardShell
      title={`Missing data · ${card.client_name}`}
      status={{ icon: UserRound, word: "Needs you", tone: "amber" }}
      actions={
        <>
          <Button variant="primary" size="sm" onClick={() => onAction({ type: "open_client", clientId: card.client_id })}>
            Open client profile
          </Button>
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
      <p className="text-xs text-text-dim">Add the value in the client profile, then continue.</p>
    </CardShell>
  );
}
