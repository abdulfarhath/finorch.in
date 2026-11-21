/**
 * Orchesh — the ONE source of truth for every enum.
 * Postgres enums (Drizzle pgEnum) and zod schemas are generated from this file.
 * Docs refer to these names. If a doc and this file disagree, this file wins.
 * Change process: edit here -> run `pnpm gen:enums` -> migration -> update docs/10-data-model.md.
 */

export const ENUMS = {
  /** How one run step was executed. UI label for "human" is "You". */
  stepMethod: ["api", "replay", "cache", "rule", "ai", "human"] as const,

  /** Result of a legality / site rule check. "ask" is a UI state, not a verdict. */
  ruleVerdict: ["allow", "human", "stop"] as const,

  /** Human gates. The AI never acts on these. */
  gateKind: [
    "LOGIN", "CAPTCHA", "OTP", "AADHAAR", "GSK", "DSC", "EVC",
    "PAYMENT", "SUBMIT", "BLOCKED", "MISSING_DATA", "PORTAL_DOWN",
  ] as const,

  /** Operations the AI may return in act(). Nothing else is executable. */
  actOp: ["CLICK", "TYPE", "SELECT", "UPLOAD", "SCROLL", "WAIT", "DONE", "BLOCKED"] as const,

  /** Element state in a value-blind snapshot. Values are never sent. */
  fieldState: ["filled", "empty", "error", "disabled"] as const,

  /** Autonomy slider per skill. Gates stay human at every level. */
  autonomy: ["suggest", "fill_pause_page", "fill_all_review"] as const,

  runStatus: [
    "queued", "running", "waiting_human", "paused", "ready_to_submit",
    "done", "failed", "stopped",
  ] as const,

  /** How a run works on the portal. prepare_check = side panel sheet + Copy, no acts (R11, docs/01). */
  runMode: ["autofill", "prepare_check"] as const,

  taskStatus: ["todo", "needs_you", "running", "done", "blocked"] as const,

  /** v1 cards. v2 cards are listed in docs/09-ui.md §6 and are NOT in v1 code. */
  card: [
    "your_turn", "field_review", "missing_data", "result", "error",
    "rule_confirm", "agent_suggest", "text",
  ] as const,

  /** Where a profile value came from. v2 adds connectors. */
  valueSource: ["manual", "upload", "you"] as const,

  /** Retention classes. Periods: docs/11-security-legal.md §6 (CHECK with CA/lawyer). */
  retentionClass: [
    "account", "client_profile", "documents", "evidence_tax", "run_logs",
    "ai_usage", "audit", "security_logs", "eval_data",
  ] as const,

  evidenceKind: ["screenshot", "receipt", "download", "field_sheet"] as const,

  aiPurpose: [
    "resolve", "recipe_write", "legality_proposal", "orchestrator",
    "change_summary", "eval",
  ] as const,

  extensionSessionStatus: ["active", "revoked", "expired"] as const,

  /** Execution tier order (R6). */
  tier: ["T0_api", "T1_cache", "T2_rule", "T3_ai", "H_human"] as const,
} as const;

export type StepMethod = (typeof ENUMS.stepMethod)[number];
export type RuleVerdict = (typeof ENUMS.ruleVerdict)[number];
export type GateKind = (typeof ENUMS.gateKind)[number];
export type ActOp = (typeof ENUMS.actOp)[number];
export type FieldState = (typeof ENUMS.fieldState)[number];
export type Autonomy = (typeof ENUMS.autonomy)[number];
export type RunStatus = (typeof ENUMS.runStatus)[number];
export type RunMode = (typeof ENUMS.runMode)[number];
export type TaskStatus = (typeof ENUMS.taskStatus)[number];
export type Card = (typeof ENUMS.card)[number];
export type RetentionClass = (typeof ENUMS.retentionClass)[number];
export type AiPurpose = (typeof ENUMS.aiPurpose)[number];
export type Tier = (typeof ENUMS.tier)[number];
