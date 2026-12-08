/**
 * #15: the API's word for a run status (contract.ts API_RUN_STATUSES). The same map lives in SQL (migration 0036
 * `api_run_status`, used by the webhook trigger); status.test.ts checks the two agree on every run status.
 * `needs_owner`: the run waits for the owner in the app. In free mode that is only a gate that is always the owner's
 * (Pay, a government Submit, OTP, captcha, card / PIN, DSC / EVC) or a field check / repair (lib/policy.ts).
 */
import type { RunStatus } from "@orchesh/shared";
import type { ApiRunStatus } from "./contract";

export const API_STATUS: Record<RunStatus, ApiRunStatus> = {
  queued: "queued", running: "running",
  waiting_human: "needs_owner", ready_to_submit: "needs_owner", needs_repair: "needs_owner",
  paused: "paused", done: "done", failed: "failed", stopped: "canceled",
};

export const apiStatus = (s: RunStatus): ApiRunStatus => API_STATUS[s];

/** What the owner must do, for a needs_owner run: the open gate's kind, else the field check or the repair. */
export function ownerTask(s: RunStatus, openGate: { kind: string; openedAt: Date } | null, updatedAt: Date): { kind: string; opened_at: string } | null {
  if (apiStatus(s) !== "needs_owner") return null;
  if (openGate) return { kind: openGate.kind, opened_at: openGate.openedAt.toISOString() };
  return { kind: s === "ready_to_submit" ? "FIELD_CHECK" : s === "needs_repair" ? "REPAIR" : "OWNER", opened_at: updatedAt.toISOString() };
}
