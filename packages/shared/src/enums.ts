/**
 * Orchesh v3 — the ONE source of truth for enums (fix kit).
 * Replace the old enums.ts with this file, then run `pnpm gen:enums` and write migrations.
 * Removed vs v2.1: autonomy, taskStatus, retentionClass, valueSource(client), card list of 8.
 */
export const ENUMS = {
  /** How one run step was done. UI label for "human" is "you". */
  stepMethod: ["replay", "cache", "rule", "ai", "repair", "human"] as const,
  /** Who made a saved step. */
  stepBy: ["ai", "you", "gate"] as const,
  runMode: ["training", "replay", "demo", "prepare"] as const,
  runStatus: ["queued", "running", "waiting_human", "paused", "ready_to_submit", "needs_repair", "done", "failed", "stopped"] as const,
  ruleVerdict: ["allow", "human", "stop"] as const,
  gateKind: ["LOGIN", "CAPTCHA", "OTP", "AADHAAR", "GSK", "DSC", "EVC", "PAYMENT", "SUBMIT"] as const,
  /** Explorer ops (training). */
  exploreOp: ["CLICK", "TYPE", "SELECT", "CHOOSE", "UPLOAD", "SCROLL", "WAIT", "OPEN", "ASK", "GATE", "DONE", "STUCK", "EXTRACT", "DRAG"] as const,
  /** Resolver ops (replay/repair). */
  actOp: ["CLICK", "TYPE", "SELECT", "UPLOAD", "SCROLL", "WAIT", "DONE", "BLOCKED", "DRAG"] as const,
  fieldState: ["filled", "empty", "error", "disabled"] as const,
  /** The 17 answer templates (plan/TEMPLATES.md). */
  template: [
    "agent_suggest", "agent_create", "subagent_pick", "teach", "run_progress", "your_turn",
    "field_review", "rule_confirm", "save_subagent", "result", "error", "missing_data",
    "table", "chart", "compare", "file_card", "text",
  ] as const,
  sessionValueSource: ["upload", "you", "ai_ask", "connector"] as const,
  evidenceKind: ["screenshot", "receipt", "download"] as const,
  aiPurpose: ["route", "explore", "repair", "tidy", "legality", "summary", "chat"] as const,
  /** Screen roles (SPEC-2 §2): Orchesh, agent, subagent, helper. */
  avatarRole: ["orchestrator", "agent", "subagent", "helper"] as const,
  avatarState: ["idle", "working", "waiting", "blocked", "done"] as const,
  /** Identity palettes in order: a new agent takes the next one. */
  agentPalette: ["gst", "shopping", "reports", "hr", "sand", "cyan"] as const,
  govAutomation: ["off", "fill"] as const,
  /** Thumbs on the `result` card (loop 8.5). */
  feedbackVote: ["up", "down"] as const,
  /** Fixed reasons for a thumbs down; no free text (SPEC-2 §3.4 e). */
  feedbackReason: ["wrong_value", "wrong_step", "stopped_early", "too_slow", "other"] as const,
  /** Working memory of a chat's task (M3 D1): open while its run works, done after it ends. */
  taskStateStatus: ["open", "done"] as const,
  /** M5 D3: how far a taught rule reaches: the user everywhere, one site (host), one saved subagent. */
  memoryScope: ["me", "site", "subagent"] as const,
  /** M5 D3: a rule from a hint waits for [keep this] (proposed); a "remember …" message is approved at once. */
  memoryStatus: ["proposed", "approved"] as const,
  /** M5 D3: where a rule came from: a "remember / always / never" message, or a hint that un-stuck a step. */
  memorySource: ["command", "correction"] as const,
} as const;

export type StepMethod = (typeof ENUMS.stepMethod)[number];
export type StepBy = (typeof ENUMS.stepBy)[number];
export type RunMode = (typeof ENUMS.runMode)[number];
export type RunStatus = (typeof ENUMS.runStatus)[number];
export type RuleVerdict = (typeof ENUMS.ruleVerdict)[number];
export type GateKind = (typeof ENUMS.gateKind)[number];
export type ExploreOp = (typeof ENUMS.exploreOp)[number];
export type ActOp = (typeof ENUMS.actOp)[number];
export type Template = (typeof ENUMS.template)[number];
export type AiPurpose = (typeof ENUMS.aiPurpose)[number];
export type AvatarRole = (typeof ENUMS.avatarRole)[number];
export type AvatarState = (typeof ENUMS.avatarState)[number];
export type AgentPalette = (typeof ENUMS.agentPalette)[number];
export type FeedbackVote = (typeof ENUMS.feedbackVote)[number];
export type FeedbackReason = (typeof ENUMS.feedbackReason)[number];
export type TaskStateStatus = (typeof ENUMS.taskStateStatus)[number];
export type MemoryScope = (typeof ENUMS.memoryScope)[number];
export type MemoryStatus = (typeof ENUMS.memoryStatus)[number];
export type MemorySource = (typeof ENUMS.memorySource)[number];
