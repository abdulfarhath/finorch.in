/**
 * #15 PUBLIC API v1: the ONE contract. Every /api/v1 route parses its input with these schemas and every response it
 * sends is one of them; the OpenAPI 3.1 document (openapi.ts) is generated from them, and packages/sdk mirrors them.
 * Pure (zod only) so unit tests and the generator import it without a database.
 *
 * R2: a run's named values go IN (start) and never come OUT: no response carries a value, only names.
 */
import { z } from "zod";

// ── scopes and keys ──────────────────────────────────────────────────────────────────────────────────────────────

export const API_SCOPES = ["runs:read", "runs:write", "skills:read", "workflows:run", "files:read"] as const;
export const zApiScope = z.enum(API_SCOPES);
export type ApiScope = z.infer<typeof zApiScope>;

/** A key as shown once: `fo_<prefix 8>_<secret 43>`. The prefix is the public id shown in the list; the whole key is hashed. */
export const API_KEY_RE = /^fo_([a-z0-9]{8})_([A-Za-z0-9_-]{43})$/;

export const zApiKeyCreate = z.strictObject({
  name: z.string().trim().min(1).max(60),
  scopes: z.array(zApiScope).min(1).max(API_SCOPES.length).transform((s) => [...new Set(s)].sort() as ApiScope[]),
});

// ── errors ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const API_ERROR_CODES = [
  "unauthorized", "forbidden_scope", "not_found", "bad_request", "conflict", "idempotency_key_reused", "idempotency_in_flight",
  "rate_limited", "workflows_not_available", "browser_unavailable", "internal", "no_credits",
] as const;
export const zApiError = z.object({
  error: z.object({
    code: z.enum(API_ERROR_CODES),
    message: z.string(),
  }),
}).meta({ id: "Error" });
export type ApiErrorBody = z.infer<typeof zApiError>;

// ── skills ───────────────────────────────────────────────────────────────────────────────────────────────────────

export const zApiSkill = z.object({
  id: z.uuid().describe("The id of a saved skill. Start a run with it."),
  name: z.string(),
  agent: z.string().describe("The agent the skill belongs to."),
  values: z.array(z.object({ name: z.string(), label: z.string() })).describe("Value names the skill types (session.x). Names only."),
  last_run_at: z.string().nullable(),
}).meta({ id: "Skill" });
export const zApiSkillList = z.object({ data: z.array(zApiSkill) }).meta({ id: "SkillList" });

// ── runs ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The API's run status. `needs_owner` = the run waits for the owner in the app (a gate that is always theirs: Pay, a
 * government Submit, OTP, captcha, card / PIN, DSC / EVC, a field check, or a repair).
 */
export const API_RUN_STATUSES = ["queued", "running", "needs_owner", "paused", "done", "failed", "canceled"] as const;
export const zApiRunStatus = z.enum(API_RUN_STATUSES);
export type ApiRunStatus = z.infer<typeof zApiRunStatus>;

/** A value name: `session.<snake>` or the bare `<snake>` (the API adds `session.`). */
export const VALUE_NAME_RE = /^(session\.)?[a-z][a-z0-9_]{0,59}$/;
export const zRunValues = z.record(z.string().regex(VALUE_NAME_RE, "A value name is session.<snake_case>."), z.string().min(1).max(4096))
  .refine((v) => Object.keys(v).length <= 60, "At most 60 values.");

export const zApiRunStart = z.strictObject({
  skill_id: z.uuid().optional(),
  workflow_id: z.uuid().optional().describe("A saved workflow: its live approved and signed version runs (scope workflows:run)."),
  values: zRunValues.optional().describe("Named values for this run only. Stored encrypted; the AI sees the names only. For a workflow: its start values, by name."),
}).refine((b) => (b.skill_id ? 1 : 0) + (b.workflow_id ? 1 : 0) === 1, "Give exactly one of skill_id or workflow_id.")
  .meta({ id: "RunStart" });
export type ApiRunStart = z.infer<typeof zApiRunStart>;

export const zApiGate = z.object({
  kind: z.string().describe("LOGIN, CAPTCHA, OTP, AADHAAR, GSK, DSC, EVC, PAYMENT, SUBMIT, FIELD_CHECK or REPAIR."),
  opened_at: z.string(),
}).meta({ id: "Gate" });

export const zApiRun = z.object({
  id: z.uuid(),
  kind: z.enum(["skill", "workflow"]).describe("skill = a run of one saved skill; workflow = a run of a saved workflow (its blocks are the steps)."),
  skill_id: z.uuid().nullable(),
  workflow_id: z.uuid().nullable().describe("Set for a workflow run: the workflow it runs."),
  status: zApiRunStatus,
  needs_owner: zApiGate.nullable().describe("Set when status is needs_owner: what the owner must do in the app. SUBMIT with ended_at set = FINORCH's part on a government portal is done and the final Submit is the owner's own; the run stays needs_owner (never done) until the owner's Submit is recorded."),
  mode: z.string().describe("replay, prepare (a government portal with automation off: the owner types and submits), training, or workflow."),
  created_at: z.string(),
  ended_at: z.string().nullable(),
  browser: z.enum(["server", "owner", "waiting"]).describe("server = the FINORCH browser runs it; owner = the owner's own Chrome runs it; waiting = no browser has taken it yet (a start answers waiting: read the run to see where it went). Where an API run goes is the owner's Settings > Tasks \"Where tasks run\": the FINORCH browser when that is chosen and set up (and the owner's credits cover it), else the owner's own Chrome (\"Ask me every time\" counts as the owner's Chrome: an API caller cannot answer the question)."),
}).meta({ id: "Run" });
export type ApiRun = z.infer<typeof zApiRun>;

export const zApiStep = z.object({
  position: z.number().int().nullable(),
  label: z.string().describe("What the step did, in words. Value names only, never a value."),
  status: z.string(),
  by: z.string(),
  at: z.string(),
}).meta({ id: "Step" });
export const zApiRunDetail = z.object({ run: zApiRun, steps: z.array(zApiStep) }).meta({ id: "RunDetail" });

// ── files ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const zApiFile = z.object({
  id: z.uuid(),
  kind: z.enum(["receipt", "download", "screenshot"]),
  name: z.string(),
  created_at: z.string(),
}).meta({ id: "File" });
export const zApiFileList = z.object({ data: z.array(zApiFile) }).meta({ id: "FileList" });

// ── webhooks ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** One event per run status change: `run.<status>` of API_RUN_STATUSES. */
export const WEBHOOK_EVENTS = API_RUN_STATUSES.map((s) => `run.${s}` as const);
export const zWebhookEvent = z.object({
  id: z.uuid().describe("Event id; the same id on every retry (dedupe on it)."),
  type: z.enum(WEBHOOK_EVENTS as unknown as [`run.${ApiRunStatus}`, ...`run.${ApiRunStatus}`[]]),
  created_at: z.string(),
  data: z.object({ run: z.object({ id: z.uuid(), status: zApiRunStatus, needs_owner: zApiGate.nullable() }) }),
}).meta({ id: "WebhookEvent" });
export type WebhookEvent = z.infer<typeof zWebhookEvent>;

/** Header names of a webhook delivery (Standard Webhooks). Signature: space-separated `v1,<base64 HMAC-SHA256(key, "<id>.<timestamp>.<raw body>")>`. */
export const WEBHOOK_HEADERS = { id: "webhook-id", timestamp: "webhook-timestamp", signature: "webhook-signature" } as const;
export const WEBHOOK_TOLERANCE_S = 300;

// ── request headers ──────────────────────────────────────────────────────────────────────────────────────────────

export const IDEMPOTENCY_HEADER = "idempotency-key";
export const zIdempotencyKey = z.string().regex(/^[\x21-\x7e]{8,128}$/, "Idempotency-Key: 8 to 128 printable characters.");
