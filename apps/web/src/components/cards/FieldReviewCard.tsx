import { CircleCheck, TriangleAlert, UserRound } from "lucide-react";
import { Status } from "@/app/(app)/settings/Status";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell } from "./CardShell";
import type { FieldReviewCardData } from "./schema";

const SOURCE_WORD: Record<FieldReviewCardData["fields"][number]["source"], string> = { upload: "Upload", you: "You", ai_ask: "You (asked)" };

/** Before submit: field, masked value, source, check. The full diff is on the Review screen (B7.4). */
export function FieldReviewCard({ card, onAction }: { card: FieldReviewCardData; onAction: OnAction }) {
  const failed = card.fields.filter((f) => !f.check.ok).length;
  return (
    <CardShell
      title={`Review before submit · ${card.session_title}`}
      status={{ icon: UserRound, word: "Needs you", tone: "amber" }}
      actions={
        <Button variant="primary" size="sm" onClick={() => onAction({ type: "open_review", runId: card.run_id })}>
          Open review
        </Button>
      }
    >
      <p className="text-sm text-text-dim">
        {card.page && `${card.page} · `}
        {card.fields.length} fields{failed > 0 && `, ${failed} to check`}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Fields to review</caption>
          <thead className="text-left text-xs text-text-dim">
            <tr className="h-8 border-b">
              <th scope="col" className="px-3 font-medium">Field</th>
              <th scope="col" className="px-3 font-medium">Value</th>
              <th scope="col" className="px-3 font-medium">Source</th>
              <th scope="col" className="px-3 font-medium">Check</th>
            </tr>
          </thead>
          <tbody>
            {card.fields.map((f, i) => (
              <tr key={i} className="h-9 border-b last:border-0">
                <th scope="row" className="px-3 text-left font-normal">{f.label}</th>
                <td className="px-3 font-mono">{f.value_masked}</td>
                <td className="px-3 text-text-dim">{SOURCE_WORD[f.source]}</td>
                <td className="px-3">
                  <Status
                    icon={f.check.ok ? CircleCheck : TriangleAlert}
                    word={f.check.word}
                    tone={f.check.ok ? "green" : "amber"}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CardShell>
  );
}
