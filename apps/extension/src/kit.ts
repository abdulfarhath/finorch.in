// Fix-kit v3 enums and UI words the extension needs before FX0.2 lands in @orchesh/shared.
// shortcut: local copy until FX0.2 lands — upgrade: import from @orchesh/shared
// Copied from fix-kit/packages/shared/src/enums.ts and terms.ts. Keep the values the same.

/** Run modes (enums.ts `runMode`). */
export const RUN_MODES = ["training", "replay", "demo", "prepare"] as const;
export type RunMode = (typeof RUN_MODES)[number];

/** Explorer ops (enums.ts `exploreOp`). Only the first seven are executed by the extension. */
export const EXPLORE_OPS = ["CLICK", "TYPE", "SELECT", "UPLOAD", "SCROLL", "WAIT", "OPEN", "ASK", "GATE", "DONE", "STUCK"] as const;

/** Gates a saved step can hold (enums.ts `gateKind`, v3: 9 kinds). */
export const STEP_GATES = ["LOGIN", "CAPTCHA", "OTP", "AADHAAR", "GSK", "DSC", "EVC", "PAYMENT", "SUBMIT"] as const;

/** Identity palettes in order (enums.ts `officerPalette`): the soldier avatar colour in the side panel. */
export const OFFICER_PALETTE = ["gst", "shopping", "reports", "hr", "sand", "cyan"] as const;
export type Palette = (typeof OFFICER_PALETTE)[number];

/** Avatar states (enums.ts `avatarState`). */
export type AvatarState = "idle" | "working" | "waiting" | "blocked" | "done";

// shortcut: local copy until FX0.2 lands — upgrade: import from @orchesh/shared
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
