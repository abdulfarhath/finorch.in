/**
 * All UI words in one place (F-06). Components import from here; no hard-coded labels.
 * Code names stay orchestrator / agent / subagent.
 */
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

/**
 * Shell words (FX3.3, FX3.4): side nav, right panel. Lowercase per plan/UI.md §5, sentence case for row titles.
 * Functions build readouts from counts and names; never from a value the user typed.
 */
export const SHELL_TERMS = {
  brand: "orchesh",
  navLabel: "main",
  sideLabel: "navigation",
  asideLabel: "activity",
  skipToContent: "skip to content",
  nav: { home: TERMS.home, runs: TERMS.runs, skills: "skills", files: "files", usage: "usage", settings: "settings" },
  officersGroup: TERMS.agents,
  live: (n: number) => `${n} live`,
  open: (n: number) => `${n} open`,
  yourTurn: TERMS.gate,
  onMission: TERMS.onMission,
  tokensThisMonth: "tokens this month",
  /** "m tok", "k tok", "tok". */
  tokUnit: (unit: "" | "k" | "m") => (unit ? `${unit} tok` : "tok"),
  keyLimit: (pct: number) => `${pct}% of key limit`,
  signOut: "sign out",
  openRun: "open",
  review: "review",
  allow: "allow",
  deny: "deny",
  ruleAsk: (domain: string, action: string) =>
    action === "*" ? `Allow the AI on ${domain}?` : `Allow ${action.replace(/_/g, " ")} on ${domain}?`,
  ruleNote: (proposed: string) => `The AI proposes ${proposed}. You confirm once.`,
  noneYourTurn: "Nothing needs you now.",
  noneOnMission: "No run is on a mission.",
  /** "step 7 of 10, replay, 0 tok". */
  stepReadout: (done: number, total: number | undefined, method: string | undefined, tokens: string) =>
    [total ? `step ${done} of ${total}` : `step ${done}`, method, `${tokens} tok`].filter(Boolean).join(", "),
  runReadout: (n: string, soldier: string) => `run ${n}, ${soldier.toLowerCase()}`,
  stepMethod: { replay: "replay", cache: "replay", rule: "rule", ai: "ai", repair: "repair", human: "you" },
  /** Row title per gate (sentence case). */
  gateTitle: {
    LOGIN: "Log in on the site",
    CAPTCHA: "Solve the captcha",
    OTP: "Enter the OTP",
    AADHAAR: "Do the Aadhaar check",
    GSK: "Visit the GST service centre",
    DSC: "Sign with your DSC",
    EVC: "Enter the EVC",
    PAYMENT: "Review and pay",
    SUBMIT: "Check fields, then submit",
  },
  /** Row title when a run waits without a real gate (stuck, paused, field review). */
  waitTitle: {
    waiting_human: "The soldier needs one step from you",
    paused: "Paused, continue when ready",
    ready_to_submit: "Check fields, then submit",
  },
} as const;
