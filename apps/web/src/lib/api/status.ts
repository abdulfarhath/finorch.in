/**
 * #15: the API's word for a run status (contract.ts API_RUN_STATUSES). The same map lives in SQL (migration 0040
 * `api_run_status`, and 0041's two-argument form used by the webhook trigger); api.bench.ts checks they agree.
 * `needs_owner`: the run waits for the owner in the app. In free mode that is only a gate that is always the owner's
 * (Pay, a government Submit, OTP, captcha, card / PIN, DSC / EVC) or a field check / repair (lib/policy.ts).
 *
 * D-integ-api: a run on a government portal owes the owner's own final Submit (`runs.gov_submit_owed`). Until that Submit
 * is recorded (`runs.owner_submit_at`), the API never says `done`: a run that ended without it (prepare mode filled and
 * stopped, a skill saved without its Submit step, a rule stop) is `needs_owner` with kind SUBMIT.
 */
import type { RunStatus, WorkflowRunStatus } from "@orchesh/shared";
import type { ApiRunStatus } from "./contract";

export const API_STATUS: Record<RunStatus, ApiRunStatus> = {
  queued: "queued", running: "running",
  waiting_human: "needs_owner", ready_to_submit: "needs_owner", needs_repair: "needs_owner",
  paused: "paused", done: "done", failed: "failed", stopped: "canceled",
};

export const apiStatus = (s: RunStatus): ApiRunStatus => API_STATUS[s];

/** A run's government Submit is still the owner's to do. */
export const submitOwed = (r: { govSubmitOwed: boolean; ownerSubmitAt: Date | null }): boolean => r.govSubmitOwed && !r.ownerSubmitAt;

/** The API status of a run, with the owner's government Submit taken into account (SQL twin: api_run_status(text, boolean)). */
// D-integ-review2 (closes SHORTCUTS 378): a Submit the owner does after the run ended is recorded by the owner's own [I submitted it]
// (or cleared by [Nothing to submit]) on the run's card (lib/owner-submit.ts); until then the run stays needs_owner (SUBMIT) with ended_at set.
export const apiStatusOf = (s: RunStatus, owed: boolean): ApiRunStatus => (s === "done" && owed ? "needs_owner" : API_STATUS[s]);

/** What the owner must do, for a needs_owner run: the open gate's kind, else the owed Submit, the field check or the repair. */
export function ownerTask(api: ApiRunStatus, s: RunStatus, openGate: { kind: string; openedAt: Date } | null, at: Date): { kind: string; opened_at: string } | null {
  if (api !== "needs_owner") return null;
  if (openGate) return { kind: openGate.kind, opened_at: openGate.openedAt.toISOString() };
  return { kind: s === "done" ? "SUBMIT" : s === "ready_to_submit" ? "FIELD_CHECK" : s === "needs_repair" ? "REPAIR" : "OWNER", opened_at: at.toISOString() };
}

/**
 * The API status of a workflow run; `owed` = one of its skill runs ended still owing the owner's government Submit.
 * D-integ-review1 (M2): an owed Submit is `needs_owner` WHATEVER the workflow's own status (held, failed, stopped, done): an API
 * client must never read a terminal failure (and retry a government filing) while the owner's Submit is still to be done.
 * D-integ-review2 (LOW-5), decided: a workflow STOPPED (canceled by the client or the owner) with a child run still owing the Submit
 * is `needs_owner` (SUBMIT) with `ended_at` set, not `canceled`: the run is over, the owner's filing is not. Once the owner answers
 * the card ([I submitted it] / [Nothing to submit]) it reads `canceled`.
 */
export const WORKFLOW_API_STATUS: Record<WorkflowRunStatus, ApiRunStatus> = {
  running: "running", waiting_owner: "needs_owner", done: "done", failed: "failed", stopped: "canceled",
};
export const workflowApiStatus = (s: WorkflowRunStatus, owed: boolean): ApiRunStatus => (owed ? "needs_owner" : WORKFLOW_API_STATUS[s]);
