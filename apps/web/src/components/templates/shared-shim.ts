// shortcut: local copy until FX0.2 lands — upgrade: import from @orchesh/shared
// Copied from fix-kit/packages/shared/src/enums.ts and terms.ts (only what the templates use).
// When FX0.2 replaces packages/shared, change this file to:
//   export { ENUMS, TERMS, type ... } from "@orchesh/shared";

export const ENUMS = {
  stepMethod: ["replay", "cache", "rule", "ai", "repair", "human"] as const,
  stepBy: ["ai", "you", "gate"] as const,
  runMode: ["training", "replay", "demo", "prepare"] as const,
  runStatus: ["queued", "running", "waiting_human", "paused", "ready_to_submit", "done", "failed", "stopped"] as const,
  ruleVerdict: ["allow", "human", "stop"] as const,
  template: [
    "agent_suggest", "agent_create", "subagent_pick", "teach", "run_progress", "your_turn",
    "field_review", "rule_confirm", "save_subagent", "result", "error", "missing_data",
    "table", "chart", "compare", "file_card", "text",
  ] as const,
  sessionValueSource: ["upload", "you", "ai_ask"] as const,
  evidenceKind: ["screenshot", "receipt", "download"] as const,
  avatarRole: ["commander", "officer", "soldier"] as const,
  avatarState: ["idle", "working", "waiting", "blocked", "done"] as const,
  officerPalette: ["gst", "shopping", "reports", "hr", "sand", "cyan"] as const,
} as const;

export type StepMethod = (typeof ENUMS.stepMethod)[number];
export type StepBy = (typeof ENUMS.stepBy)[number];
export type RunMode = (typeof ENUMS.runMode)[number];
export type RunStatus = (typeof ENUMS.runStatus)[number];
export type RuleVerdict = (typeof ENUMS.ruleVerdict)[number];
export type Template = (typeof ENUMS.template)[number];
export type AvatarRole = (typeof ENUMS.avatarRole)[number];
export type AvatarState = (typeof ENUMS.avatarState)[number];
export type OfficerPalette = (typeof ENUMS.officerPalette)[number];

export const TERMS = {
  orchestrator: "commander",
  agent: "officer",
  agents: "officers",
  subagent: "soldier",
  subagents: "soldiers",
  run: "run",
  runs: "runs",
  session: "session",
  gate: "your turn",
  training: "training",
  replay: "replay",
  repair: "repair",
  home: "command deck",
  order: "your order",
  giveOrder: "give order",
  newSession: "new session",
  startTraining: "start training",
  uploadGuide: "upload a guide",
  showYourself: "i will show you",
  continueAfterGate: "i entered it, continue",
  saveSoldier: "save and sign",
  onMission: "on mission",
  stateLabel: { idle: "ready", working: "working", waiting: "your turn", blocked: "failed", done: "done" },
} as const;
