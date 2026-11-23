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
  /** Polite live region when the panel counts change. */
  announce: (turn: number, live: number) => `${turn} ${TERMS.gate}, ${live} ${TERMS.onMission}.`,
  ruleUnreadable: "This rule could not be read.",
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

/** List states (States.html): loading, empty, error, offline, no api key. */
export const STATE_TERMS = {
  loading: "loading",
  retry: "retry",
  addKey: "add key",
  giveOrder: "give an order",
  error: (what: string) => `${what} did not load. The server did not answer.`,
  offline: "You are offline. What you see may be old.",
  noKey: "Add your Anthropic API key to give orders. Saved soldiers can still replay.",
} as const;

/** Welcome (Welcome.html): three steps, then the first order. */
export const WELCOME_TERMS = {
  pageTitle: "welcome",
  title: (name: string) => `welcome, ${name}`,
  lead: "Three steps, then give your first order.",
  doneCount: (n: number, of: number) => `${n} of ${of} done`,
  cols: { step: "step", why: "why", state: "state", action: "action" },
  steps: {
    mfa: { title: "Turn on MFA", why: "Your account holds work data", act: "turn on" },
    key: { title: "Add your Anthropic API key", why: "The AI runs on your own key", act: "add key" },
    extension: { title: "Install the browser extension", why: "Soldiers work in your own browser", act: "install" },
  },
  view: "view",
  state: { done: "done", next: TERMS.gate, todo: "not begun" },
  officersTitle: `meet your ${TERMS.agents}`,
  officerSummary: (officers: number, soldiers: number) =>
    `${officers} ${officers === 1 ? TERMS.agent : TERMS.agents}, ${soldiers} ${soldiers === 1 ? TERMS.subagent : TERMS.subagents}`,
  soldierCount: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  firstOrder: TERMS.giveOrder,
} as const;

/** Sign-in pages (SignIn.html). Field labels stay in the auth forms (their logic is kept as is). */
export const AUTH_TERMS = {
  signIn: "sign in",
  twoStep: "two-step check",
  signUp: "create your account",
  forgot: "reset your password",
  reset: "set a new password",
  commander: "the commander",
} as const;

/**
 * Run page words (FX5.8, FX6.2: RunTraining.html, RunYourTurn.html, FieldReview.html, RunResult.html).
 * Lowercase for headings, buttons and readouts; sentence case for row titles and notes. Never a value.
 */
export const RUN_TERMS = {
  crumbRuns: TERMS.runs,
  crumbLabel: "breadcrumb",
  runNo: (n: string) => `run ${n}`,
  checkFields: "check fields",
  trainingTitle: (goal: string) => `${TERMS.training}: ${goal}`,
  replayTitle: (name: string) => `${TERMS.replay}: ${name}`,
  trainingLead: "The AI does each step in your browser tab. Every step that works is saved.",
  replayLead: "The soldier does its saved steps in your browser tab. You do every gate.",
  pausedLead: "The run is paused. Nothing happens in your tab until you resume.",
  newSoldier: (officer: string | null) =>
    officer ? `${officer.toLowerCase()} ${TERMS.agent}, new ${TERMS.subagent}` : `new ${TERMS.subagent}`,
  soldierVersion: (name: string, v: number | null) => (v === null ? name.toLowerCase() : `${name.toLowerCase()} v${v}`),
  firstRun: "first run, ai + you",
  tokTime: (tok: string, time: string) => `${tok} tok, ${time}`,
  yoursTime: (time: string) => `${time} yours`,
  stepsSaved: "steps saved",
  savedOf: (n: number, m: number | null) => (m ? `${n} of about ${m} saved` : `${n} saved`),
  stepOf: (n: number, m: number | null) => (m ? `step ${n} of ${m}` : `step ${n}`),
  waitsOnYou: "waits on you",
  steps: "steps",
  stepsCaption: "Steps of this run, in order",
  cols: { no: "no.", step: "step", method: "method", state: "state", time: "time" },
  method: { ai: "ai", you: "you", gate: "gate", replay: "replay", cache: "replay", rule: "rule", repair: "repair" },
  turns: (n: number) => `${n} ${n === 1 ? "turn" : "turns"}`,
  stepState: { saved: "done, saved", done: "done", working: "working", next: "next, your turn", failed: "failed" },
  yourTurnOn: (gate: string) => `your turn, ${gate}`,
  failedBecause: (reason: string) => `failed, ${reason.replace(/_/g, " ")}`,
  waitingFor: (time: string) => `waiting ${time}`,
  noSteps: "No steps yet. Each step shows here as soon as it is done.",
  thisRun: "this run",
  kv: { session: TERMS.session, browser: "browser", extension: "extension", site: "site" },
  connected: "connected",
  notConnected: "not connected",
  unknown: "not known yet",
  control: "control",
  pause: "pause",
  resume: "resume",
  takeOver: "take over",
  stop: "stop",
  retry: "retry",
  runAgain: "run again",
  stopConfirm: "Stop this run? Steps already saved stay saved.",
  done: {
    pause: "Run paused.",
    resume: "Run resumed.",
    take_over: "You have the tab. The AI waits until you resume.",
    stop: "Run stopped.",
    continue: "The run goes on.",
    confirm: "Over to you. Submit on the site in your tab.",
    retry: "A new run started.",
  },
  working: "working",
  yourTurn: TERMS.gate,
  noneYourTurn: "Nothing needs you now.",
  yourTurnTitle: (what: string) => `${TERMS.gate}: ${what}`,
  gateWhat: {
    LOGIN: "log in", CAPTCHA: "solve the captcha", OTP: "enter the otp", AADHAAR: "do the aadhaar check",
    GSK: "visit the service centre", DSC: "sign with your dsc", EVC: "enter the evc", PAYMENT: "review and pay",
    SUBMIT: "submit", BLOCKED: "do one step", MISSING_DATA: "add a missing value", PORTAL_DOWN: "wait for the site",
  },
  gateDo: {
    LOGIN: "Log in on the site in your tab.",
    CAPTCHA: "Solve the captcha in your tab.",
    OTP: "Type the OTP in your tab. Orchesh does not read it.",
    AADHAAR: "Do the Aadhaar check in your tab.",
    GSK: "Book or finish the service centre visit, then come back.",
    DSC: "Sign with your DSC in your tab.",
    EVC: "Enter the EVC in your tab.",
    PAYMENT: "Check the amount and pay in your tab.",
    SUBMIT: "Check the page and press submit in your tab yourself.",
    BLOCKED: "The AI could not do this step. Do this one step yourself in your tab; it is saved.",
    MISSING_DATA: "A value is missing. Add it in the session, then continue.",
    PORTAL_DOWN: "The site is not answering. Continue when it is back.",
  },
  waitingLead: "The run waits for one step from you in your tab.",
  gateOff: "The AI is off for this step. Nothing is captured while it is your turn: no page snapshot, no screenshot.",
  goToTab: "go to the site tab",
  continueAfterGate: TERMS.continueAfterGate,
  reviewTitle: "check fields, then you submit",
  reviewLead: "The values are in this session. They are not shown here: check them in your tab. The AI never saw them.",
  filledOf: (n: number, m: number) => `${n} of ${m} filled`,
  reviewCaption: "Values this run types, by name. Values are not shown.",
  reviewCols: { name: "value name", label: "label", source: "source", state: "state", edit: "edit" },
  source: { upload: "session file", you: "you", ai_ask: "asked" },
  fieldState: { filled: "filled", missing: "missing", fails: "filled, check fails", empty: "empty, optional" },
  edit: "edit",
  editLabel: (label: string) => `edit ${label} in the session`,
  confirm: "all correct, i will submit",
  confirmNote: "The run hands the tab back to you. You press submit on the site yourself.",
  fixFirst: "Fix the missing or failing values in the session first.",
  noFields: "This run types no values.",
  reviewError: "The fields of this run could not be read.",
  resultTitle: { done: "done", failed: "failed", stopped: "stopped" },
  resultWithReceipt: "done: receipt received",
  receipt: "receipt",
  noReceipt: "No receipt reference was stored for this run.",
  ended: "ended",
  soldier: TERMS.subagent,
  failedAt: (step: string) => `Failed at step ${step}.`,
  tokensForRun: "tokens for this run",
  tokCols: { purpose: "purpose", calls: "calls", input: "input", output: "output", cacheRead: "cache read" },
  purpose: { route: "route", explore: "ai steps", repair: "repair", tidy: "tidy", legality: "site rules", summary: "summary", chat: "chat" },
  noTokens: "This run used no AI tokens.",
  byMethod: "steps by method",
  evidence: "evidence",
  evCols: { kind: "kind", step: "step", time: "time", action: "action" },
  evKind: { screenshot: "masked screenshot", receipt: "receipt" },
  view: "view",
  viewLabel: (kind: string, time: string) => `view ${kind} from ${time} (opens in a new tab)`,
  allEvidence: "all evidence",
  noEvidence: "No evidence for this run. A masked screenshot before submit and the receipt are kept when they exist.",
  saveSoldier: "save the soldier",
  saveSoldierLead: "Training is done. Save and sign the soldier so the next run replays these steps.",
  status: {
    queued: "queued", running: "working", waiting_human: "your turn", paused: "paused",
    ready_to_submit: "check fields", done: "done", failed: "failed", stopped: "stopped",
  },
  /** Polite live region: said when the status or a step changes, never on every poll. */
  announceStatus: (status: string) => `Run is ${status}.`,
  announceStep: (step: string, state: string) => `Step ${step}: ${state}.`,
  liveOff: "Live updates stopped. Reload the page to try again.",
  /** 48 -> "48 s", 240 -> "4 min", 4000 -> "1 h 6 min". */
  duration: (secs: number) => {
    const s = Math.max(0, Math.round(secs));
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min`;
    return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  },
  emptyCell: "none",
  tok: (n: string) => `${n} tok`,
  runIsLive: "Run is live",
  extensionHint: "Open the Orchesh extension side panel to follow the run.",
} as const;
