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

/** Runs page (FX8.1, Runs.html). Readouts are "state, reason" (plan/UI.md §5). */
export const RUNS_TERMS = {
  pageTitle: TERMS.runs,
  filterLabel: "filter runs",
  filters: { all: "all", running: "running", your_turn: TERMS.gate, failed: "failed", done: "done" },
  filterCount: (word: string, n: number) => `${word} ${n}`,
  cols: {
    run: TERMS.run, soldier: TERMS.subagent, session: TERMS.session, state: "state", mode: "mode",
    steps: "steps", tokens: "tokens", when: "when", action: "action",
  },
  caption: "Runs, newest first",
  runLabel: (n: string) => `run ${n}`,
  newSoldier: (goal: string) => `${goal} (new)`,
  untitledTraining: "new task",
  mode: { training: TERMS.training, replay: TERMS.replay, demo: "demo", prepare: "prepare + check" },
  state: {
    queued: "queued",
    running: "running",
    training: TERMS.training,
    waiting_human: TERMS.gate,
    paused: "paused",
    ready_to_submit: "your turn, submit",
    done: "done",
    failed: "failed",
    stopped: "stopped",
  },
  /** "your turn, otp" / "running, step 7" / "failed, step 4". */
  stateWith: (word: string, reason: string | null) => (reason ? `${word}, ${reason}` : word),
  stepNo: (n: number) => `step ${n}`,
  open: "open",
  save: "save",
  openRun: (n: string) => `open run ${n}`,
  saveRun: (n: string) => `save the soldier of run ${n}`,
  empty: "No runs yet. Give an order to start one.",
  emptyFilter: "No runs in this filter.",
  giveOrder: TERMS.giveOrder,
  more: (n: number) => `Showing the newest ${n} runs.`,
  yesterday: "yesterday",
} as const;

/** Officers page (FX8.2, Officers.html). */
export const OFFICERS_TERMS = {
  pageTitle: TERMS.agents,
  allOfficers: `all ${TERMS.agents}`,
  summary: (officers: number, soldiers: number) =>
    `${officers} ${officers === 1 ? TERMS.agent : TERMS.agents}, ${soldiers} ${soldiers === 1 ? TERMS.subagent : TERMS.subagents}`,
  soldierCount: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  soldiers: TERMS.subagents,
  soldiersOf: (officer: string) => `${TERMS.subagents} of ${officer}`,
  showAll: `show all ${TERMS.agents}`,
  trainSoldier: "train a soldier",
  filterNote: (officer: string) => `Showing the ${officer} ${TERMS.agent} only.`,
  cols: {
    soldier: TERMS.subagent, officer: TERMS.agent, version: "version", runs: TERMS.runs, avgTokens: "avg tokens",
    state: "state", action: "action",
  },
  version: (v: number) => `v${v}, signed`,
  draft: "draft",
  noVersion: "no version",
  state: { ready: "ready", save: "your turn, save", failed: "failed, last run", none: "not trained" },
  open: "open",
  review: "review",
  openAria: (name: string) => `open ${name}`,
  reviewAria: (name: string) => `review the draft of ${name}`,
  empty: "No officers yet. Give an order and the commander trains your first soldier.",
  noSoldiers: "No soldiers here yet.",
  unknownOfficer: "There is no officer with that name. Showing all officers.",
} as const;

/** Soldier page (FX8.2, Soldier.html). Value names only, never values (R2, R3). No autonomy (F-09). */
export const SOLDIER_TERMS = {
  crumb: "breadcrumb",
  title: (name: string) => `${name.toLowerCase()} ${TERMS.subagent}`,
  officerOf: (officer: string) => `${officer.toLowerCase()} ${TERMS.agent}`,
  signed: (v: number, date: string) => `v${v}, signed ${date}`,
  signatureFailed: (v: number) => `v${v}, signature check failed`,
  noLive: "no signed version",
  runsAvg: (runs: number, avg: string | null) =>
    `${runs} ${runs === 1 ? TERMS.run : TERMS.runs}${avg ? `, avg ${avg} tok` : ""}`,
  verifyFailed: "The signed version failed its check (signature, hash or files). Runs of it are refused.",
  savedSteps: "saved steps",
  stepsCount: (n: number, yours: number) => `${n} steps, ${yours} yours`,
  stepsCaption: "Saved steps in order",
  cols: { no: "no.", step: "step", page: "page", target: "target", valueFrom: "value from", who: "who" },
  label: (l: string) => `label “${l}”`,
  sessionFile: (name: string) => `session file: ${name}`,
  who: { you: "you", replay: TERMS.replay },
  noSteps: "This version has no saved steps yet.",
  gates: "your turn steps",
  gatesNote: "These steps are always yours.",
  gateAt: (kind: string, step: string) => `${kind.toLowerCase()}, step ${step}`,
  noGates: "No step needs you.",
  values: "value names",
  valuesNote: "Names the steps use. Each run takes the values from its session.",
  noValues: "This soldier types no values.",
  lastRuns: "last runs",
  noRuns: "No runs yet.",
  versions: "versions",
  current: (v: number) => `v${v}, current`,
  versionWord: (v: number) => `v${v}`,
  versionState: { approved: "signed", draft: "draft, not signed", retired: "retired" } as Record<string, string>,
  diff: "diff",
  diffAria: (v: number) => `show what changed in v${v}`,
  diffTitle: (v: number, prev: number | null) => (prev ? `changes: v${v} against v${prev}` : `changes: v${v}, first version`),
  diffFailed: "The stored files of this version failed their check, so no diff is shown.",
  review: "review",
  sites: "sites",
  rules: "rules",
  noRule: "no saved rule",
  control: "control",
  run: "run",
  running: "starting",
  changeSteps: "change steps",
  runFailed: "The run did not start.",
} as const;

/** Save new soldier (FX8.2, SaveSoldier.html). */
export const SAVE_SOLDIER_TERMS = {
  pageTitle: "save the new soldier",
  newVersionTitle: (name: string) => `save ${name.toLowerCase()}, new version`,
  crumbSave: "save",
  trainingDone: (n: string) => `training run ${n} done`,
  name: "soldier name",
  putUnder: "put it under",
  officerName: (name: string) => `${name} officer`,
  best: (pct: number, why: string | null) => `best match ${pct} %${why ? `, ${why}` : ""}`,
  alsoFits: (pct: number) => `also fits ${pct} %`,
  samePortal: "same portal",
  sameWords: "same words",
  newOfficer: "new officer",
  newOfficerName: "new officer name",
  nameIt: "name it",
  savedSteps: "saved steps",
  nextRun: "next run: about 0–2k tok",
  gates: "your turn steps",
  values: "value names",
  noValues: "No value names.",
  save: TERMS.saveSoldier,
  saving: "saving",
  discard: "discard",
  discardConfirm: "Discard this draft? It is not signed, and no run can use it.",
  notDraft: "This draft is already saved or discarded.",
  notFound: "This draft was not found.",
  checkFailed: "The saved steps failed their check. Train the task again.",
  needName: "Enter a name for the new officer.",
  officerGone: "That officer is gone. Pick another one.",
  invalid: "Check the form and try again.",
} as const;

/** Files page (FX8.5, Files.html). Files only; session values are never listed here (R2, R3). */
export const FILES_TERMS = {
  pageTitle: "files",
  filterLabel: "filter files",
  filters: { all: "all", uploads: "uploads", receipts: "receipts", evidence: "evidence" },
  cols: { file: "file", session: TERMS.session, run: TERMS.run, kind: "kind", size: "size", date: "date", action: "action" },
  caption: "Files of your sessions, newest first",
  kind: { upload: "upload", receipt: "receipt", download: "download", screenshot: "masked screenshot" },
  open: "open",
  download: "download",
  openAria: (name: string) => `open ${name}`,
  downloadAria: (name: string) => `download ${name}`,
  empty: "No files yet. Attach files to a session in the command deck.",
  emptyFilter: "No files in this filter.",
  evidenceName: (kind: string, run: string) => `${kind}, run ${run}`,
} as const;

/** Templates gallery (FX8.5, Templates.html). */
export const TEMPLATE_GALLERY_TERMS = {
  pageTitle: "answer templates",
  summary: (n: number) => `${n} templates, ai sends json only`,
  sampleNote: "Sample data only. Every name, number and id below is made up.",
  sampleAction: (type: string) => `Sample only: "${type.replace(/_/g, " ")}" does nothing here.`,
  describe: {
    agent_suggest: "Which officer and soldier fit",
    agent_create: "Make a new officer",
    subagent_pick: "Pick from many soldiers",
    teach: "Learn a new task",
    run_progress: "Run steps live",
    your_turn: "A step only you do",
    field_review: "Check fields before submit",
    rule_confirm: "Confirm a site rule once",
    save_subagent: "Save and place a new soldier",
    result: "Run finished, proof",
    error: "What failed, next action",
    missing_data: "Ask for a missing value",
    table: "Rows of data",
    chart: "Numbers over time",
    compare: "Two or more options",
    file_card: "One file",
    text: "Fallback only",
  },
} as const;
