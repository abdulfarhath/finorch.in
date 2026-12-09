import { Check, CircleDashed, CircleX, Hand, Loader, Minus, Square, type LucideIcon } from "lucide-react";
import type { WorkflowBlockStatus, WorkflowRunStatus } from "@orchesh/shared";
import { blockStatusWord, runStatusWord, statusTone } from "@/lib/workflows/run-json";

const ICON: Record<WorkflowBlockStatus | WorkflowRunStatus, LucideIcon> = {
  pending: CircleDashed, running: Loader, waiting_owner: Hand, done: Check, failed: CircleX, skipped: Minus, stopped: Square,
};

/** A state is an icon AND a word, never colour alone (rule U3). `kind` says which word list to use. */
export function StatusMark({ status, kind }: { status: WorkflowBlockStatus | WorkflowRunStatus; kind: "block" | "run" }) {
  const Icon = ICON[status];
  const word = kind === "run" ? runStatusWord(status as WorkflowRunStatus) : blockStatusWord(status as WorkflowBlockStatus);
  return (
    <span className={`wf-mark is-${statusTone(status)}`}>
      <Icon aria-hidden size={14} />
      {word}
    </span>
  );
}
