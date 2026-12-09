/**
 * #5 WORKFLOWS (D-wf1): a workflow run for the browser. `WorkflowRunView` holds Dates; the page and its poll pass
 * plain JSON. Pure helpers for the run page: is it still live, what to say when a poll brings a change, which block
 * is the current one. Names and plain lines only, never a value (R2).
 */
import { WORKFLOW_UI_TERMS as T, type WorkflowBlockStatus, type WorkflowRunStatus } from "@orchesh/shared";
import type { WorkflowRunView } from "./types.ts";

export type RunJson = Omit<WorkflowRunView, "createdAt" | "endedAt"> & { createdAt: string; endedAt: string | null };

export const runToJson = (v: WorkflowRunView): RunJson => ({ ...v, createdAt: v.createdAt.toISOString(), endedAt: v.endedAt ? v.endedAt.toISOString() : null });

/** A run that can still change: poll it. */
export const isLiveRun = (s: WorkflowRunStatus): boolean => s === "running" || s === "waiting_owner";

/** The run's own status sentence, and what each block says (icon + word on screen, never colour only). */
export const runStatusWord = (s: WorkflowRunStatus): string => T.runStatus[s];
export const blockStatusWord = (s: WorkflowBlockStatus): string => T.blockStatus[s];

/** What to say in the polite live region when a poll brings a change: the run status first, else the first block that changed. */
export function runChange(prev: RunJson, next: RunJson): string {
  if (prev.status !== next.status) return T.announce(runStatusWord(next.status));
  const before = new Map(prev.blocks.map((b) => [b.id, b.status]));
  const changed = next.blocks.find((b) => before.get(b.id) !== b.status);
  return changed ? `${changed.label}: ${blockStatusWord(changed.status)}` : "";
}

/** "3 of 5 steps done" style counts for the header line. */
export function doneCount(v: Pick<RunJson, "blocks">): { done: number; total: number } {
  return { done: v.blocks.filter((b) => b.status === "done" || b.status === "skipped").length, total: v.blocks.length };
}

/** The tone of a status: live (working), wait (needs the owner), err, ok or muted. Matches the run page's `.is-*` classes. */
export function statusTone(s: WorkflowBlockStatus | WorkflowRunStatus): "live" | "wait" | "err" | "muted" {
  if (s === "running") return "live";
  if (s === "waiting_owner") return "wait";
  if (s === "failed") return "err";
  return "muted";
}
