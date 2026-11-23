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

/** Extension start replies (FX4.4, apps/extension CONTRACT.md §3): what the chat says after a run starts. */
export const EXT_START_TERMS = {
  ok: "Started. The extension picked it up; watch it in your browser tab.",
  none: "Started. Open the Orchesh extension side panel to follow it.",
  not_paired: "Started, but this browser is not paired. Pair the extension in Settings.",
  busy: "Started, but the extension is busy with another recording. Stop that first.",
  no_hosts: "Started, but no site is allowed yet. Confirm a site rule first.",
  no_tab: "Started. Open the site in a tab the extension may use, then start it from the side panel.",
  bad_url: "Started, but the start page is not a safe https link.",
  not_allowed_url: "Started, but the start site has no confirmed site rule. Confirm it first.",
  not_granted: "Started. Press allow for the site in the extension side panel.",
  open_failed: "Started, but the browser did not open the tab.",
  no_page: "Started. Open the site in a tab the extension may use.",
  no_recorder: "Started, but the recorder did not start in the tab.",
  binds_failed: "Started, but the extension could not read the session names.",
  failed: "Started, but the extension did not pick it up. Open the side panel.",
} as const;

/** Command deck (Main.html) and commander chat (Commander.html, Train.html) words (FX4.3, FX4.4). */
export const DECK_TERMS = {
  greeting: (name: string) => `how can i help${name.trim() ? `, ${name.trim().split(/\s+/)[0]!.toLowerCase()}` : ""}?`,
  lead: `Give an order. I send it to the right ${TERMS.agent}, or I learn the task with you.`,
  counts: {
    live: (n: number) => `${n} running`,
    turn: (n: number) => `${n} need you`,
    soldiers: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  },
  orderPlaceholder: "Renew the LUT for ABC Traders",
  replyPlaceholder: `Reply to the ${TERMS.orchestrator}`,
  orderHint: "Enter gives the order. Shift and Enter adds a new line. Do not type PAN, Aadhaar, OTP or passwords.",
  orderEmpty: "Type an order.",
  officerAuto: `${TERMS.agent}: auto`,
  officerPick: (name: string) => `${TERMS.agent}: ${name.toLowerCase()}`,
  officerLabel: `choose the ${TERMS.agent}`,
  attachFile: "attach file",
  attachSoon: "Attach files on the session page (not here yet).",
  attached: "attached to the session",
  attachFailed: "The file was not attached. Try again.",
  working: "working",
  routeTitle: "route of your last order",
  routeNone: "No order yet.",
  routeYou: "you",
  routeOrderGiven: "order given",
  routeBy: (by: "router" | "ai" | "code", tok: number) => (by === "router" ? "routed, 0 tok" : by === "ai" ? `routed, ${tok} tok` : "code"),
  routeOfficer: (name: string) => `${name.toLowerCase()} ${TERMS.agent}`,
  routeNoOfficer: `no ${TERMS.agent} yet`,
  routePicked: (soldier: string) => `picked ${soldier.toLowerCase()}`,
  routeNoSoldier: `no ${TERMS.subagent} yet`,
  routeSite: "the site",
  routeSiteNote: "in your browser",
  routeStep: (n: number) => `step ${n}`,
  officersTitle: `your ${TERMS.agents}`,
  officersCount: (o: number, s: number) =>
    `${o} ${o === 1 ? TERMS.agent : TERMS.agents}, ${s} ${s === 1 ? TERMS.subagent : TERMS.subagents}`,
  soldierCount: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  trainSoldier: `train a ${TERMS.subagent}`,
  noOfficers: `No ${TERMS.agents} yet. Give an order and I learn it with you.`,
  chatTitle: `${TERMS.orchestrator} chat`,
  chatLog: "conversation",
  you: "you",
  meta: (who: string, time: string, extra?: string) => [who, time, extra].filter(Boolean).join(", "),
  tok: (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k tok` : `${n} tok`),
  code: "code",
  guideTitle: TERMS.uploadGuide,
  guideText: "paste the guide",
  guideFile: "or choose a file (.txt, .md or a text .pdf, up to 200 KB)",
  guideSend: `${TERMS.startTraining} with this guide`,
  guideCancel: "cancel",
  guideNote: "The guide is saved with this session. The AI reads it as hints; remove personal data from it first.",
  done: "Done.",
} as const;
