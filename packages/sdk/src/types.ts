/**
 * @finorch/sdk: plain types that mirror apps/web/src/lib/api/contract.ts (the zod contract) by hand.
 * No zod, no import from apps/web. Fields are snake_case as on the wire. Names only, never a value (R2).
 */

export type ApiScope = "runs:read" | "runs:write" | "skills:read" | "workflows:run" | "files:read";

export type ApiErrorCode =
  | "unauthorized" | "forbidden_scope" | "not_found" | "bad_request" | "conflict" | "idempotency_key_reused"
  | "idempotency_in_flight" | "rate_limited" | "workflows_not_available" | "browser_unavailable" | "internal" | "no_credits";

export type RunStatus = "queued" | "running" | "needs_owner" | "paused" | "done" | "failed" | "canceled";

export interface Skill {
  id: string;
  name: string;
  agent: string;
  values: { name: string; label: string }[];
  last_run_at: string | null;
}
export interface SkillList { data: Skill[] }

export interface Gate {
  kind: string;
  opened_at: string;
}

export interface Run {
  id: string;
  /** skill = a run of one saved skill; workflow = a run of a saved workflow (its blocks are the steps). */
  kind: "skill" | "workflow";
  skill_id: string | null;
  /** Set for a workflow run. */
  workflow_id: string | null;
  status: RunStatus;
  /**
   * Set when status is needs_owner. SUBMIT with ended_at set: FINORCH's part on a government portal is done and the final
   * Submit is the owner's own; such a run is never `done` until the owner's Submit is recorded.
   */
  needs_owner: Gate | null;
  /** replay, prepare (government portal, automation off), training, or workflow. */
  mode: string;
  created_at: string;
  ended_at: string | null;
  /**
   * server = the FINORCH browser; owner = the owner's own Chrome; waiting = no browser has taken it yet. An API run goes where the
   * owner's Settings > Tasks "Where tasks run" says: the FINORCH browser when chosen and set up, else the owner's own Chrome.
   */
  browser: "server" | "owner" | "waiting";
}

export interface Step {
  position: number | null;
  label: string;
  status: string;
  by: string;
  at: string;
}
export interface RunDetail { run: Run; steps: Step[] }

export interface RunFile {
  id: string;
  kind: "receipt" | "download" | "screenshot";
  name: string;
  created_at: string;
}
export interface FileList { data: RunFile[] }

/** Body of POST /api/v1/runs: exactly one of skill_id or workflow_id. */
export type RunStartBody =
  | { skill_id: string; workflow_id?: undefined; values?: Record<string, string> }
  | { workflow_id: string; skill_id?: undefined; values?: Record<string, string> };

export type WebhookEventType = `run.${RunStatus}`;
export interface WebhookEvent {
  id: string;
  type: WebhookEventType;
  created_at: string;
  data: { run: { id: string; status: RunStatus; needs_owner: Gate | null } };
}

export const WEBHOOK_SIGNATURE_HEADER = "webhook-signature";
export const WEBHOOK_TIMESTAMP_HEADER = "webhook-timestamp";
export const WEBHOOK_ID_HEADER = "webhook-id";
