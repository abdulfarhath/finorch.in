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

/** Sessions (FX4.5, Session.html): list, new, session page, files, values. Counts and names only, never a value. */
export const SESSION_TERMS = {
  listTitle: "sessions",
  pageTitle: TERMS.session,
  newTitle: TERMS.newSession,
  heading: (title: string) => `${TERMS.session}: ${title}`,
  started: (time: string) => `started ${time}`,
  runCount: (n: number) => `${n} ${n === 1 ? TERMS.run : TERMS.runs}`,
  dataCount: (values: number, files: number) => `${values} ${values === 1 ? "value" : "values"}, ${files} ${files === 1 ? "file" : "files"}`,
  valuesTitle: "values in this session",
  filesTitle: "files in this session",
  runsTitle: "runs in this session",
  cols: {
    field: "field", value: "value", from: "from", state: "state", file: "file", aiName: "name for the ai", size: "size",
    added: "added", action: "action", run: TERMS.run, soldier: TERMS.subagent, mode: "mode", started: "started",
    session: TERMS.session, files: "files", values: "values", runs: TERMS.runs, lastUsed: "last used",
  },
  source: { upload: (file: string | null) => (file ? `${file} upload` : "file upload"), you: "you", ai_ask: "asked by the ai" },
  valueState: { filled: "filled", empty: "empty", invalid: "check failed" },
  training: TERMS.training,
  masked: "••••••",
  show: "show",
  hide: "hide",
  showLabel: (name: string) => `show the value of ${name}`,
  hideLabel: (name: string) => `hide the value of ${name}`,
  revealNote: "Shown to you only. Each look is written to the audit log.",
  addFile: "add file",
  upload: "upload",
  uploading: "uploading",
  fileLabel: "file",
  fileHint: "PDF, PNG or JPG, up to 10 MB.",
  fileNameLabel: "name for the ai",
  fileNameHint: "The AI sees this name only, never the file. Lowercase words, like pan_card.",
  view: "view",
  viewLabel: (file: string) => `view ${file}`,
  remove: "remove",
  removeLabel: (file: string) => `remove ${file}`,
  confirmRemove: "yes, remove",
  keep: "keep",
  rename: "rename",
  save: "save",
  cancel: "cancel",
  titleLabel: "session name",
  titleOptional: "session name (optional)",
  titleHint: (fallback: string) => `Leave it empty for "${fallback}".`,
  create: "create session",
  newLead: "A session holds the files and values of one piece of work. Open it again later to reuse them.",
  deleteSession: "delete session",
  confirmDelete: "yes, delete it",
  keepSession: "keep it",
  deleteNote: "This deletes every value and file in this session. Runs stay in the runs list.",
  emptied: "The values and files were deleted. The session stays because its runs stay in the runs list.",
  note: "The session keeps its values and files encrypted. Open the session again to reuse them. The AI sees field names only.",
  noValues: "No values yet. Add a file, or answer the commander when it asks.",
  noFiles: "No files yet.",
  noRuns: "No runs in this session yet.",
  noSessions: "No sessions yet.",
  open: "open",
  extract: {
    found: (n: number) => `${n} ${n === 1 ? "value" : "values"} read from the file. No AI was used.`,
    none: "No known values found in the file.",
    noText: "No text found in this PDF. The AI will ask for the values it needs.",
    image: "Images are not read. The AI will ask for the values it needs.",
  },
} as const;
