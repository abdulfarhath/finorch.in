import { CircleCheck, CircleX, FileText, OctagonX } from "lucide-react";
import { zRunStatus } from "@orchesh/shared";
import { Button } from "@/components/ui/button";
import type { OnAction } from "./actions";
import { CardShell, type StatusProps } from "./CardShell";
import type { ResultCardData } from "./schema";

const S = zRunStatus.enum;

const ENDED: Record<ResultCardData["status"], StatusProps> = {
  [S.done]: { icon: CircleCheck, word: "Done", tone: "green" },
  [S.failed]: { icon: CircleX, word: "Failed", tone: "red" },
  [S.stopped]: { icon: OctagonX, word: "Stopped", tone: "red" },
};

const EVIDENCE_WORD: Record<ResultCardData["evidence"][number]["kind"], string> = {
  screenshot: "Screenshot",
  receipt: "Receipt",
  download: "Download",
  field_sheet: "Field sheet",
};

/** End of run: state, ARN, evidence. */
export function ResultCard({ card, onAction }: { card: ResultCardData; onAction: OnAction }) {
  return (
    <CardShell
      title={`${card.task_name} · ${card.client_name}`}
      status={ENDED[card.status]}
      actions={
        <Button size="sm" onClick={() => onAction({ type: "open_run", runId: card.run_id })}>
          Open run
        </Button>
      }
    >
      {card.arn && (
        <p className="text-sm">
          <span className="text-text-dim">ARN </span>
          <span className="font-mono">{card.arn}</span>
        </p>
      )}
      {card.evidence.length > 0 && (
        <ul aria-label="Evidence" className="flex flex-wrap gap-2">
          {card.evidence.map((e) => (
            <li key={e.id}>
              <Button variant="ghost" size="sm" onClick={() => onAction({ type: "open_evidence", evidenceId: e.id })}>
                <FileText aria-hidden />
                {EVIDENCE_WORD[e.kind]}: {e.label}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  );
}
