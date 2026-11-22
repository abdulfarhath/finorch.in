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

/** Usage (Usage.html): raw token counts, no billing, no money. */
export const USAGE_TERMS = {
  pageTitle: "usage",
  filterLabel: "filter",
  tabs: { session: "by session", run: "by run", soldier: "by soldier" },
  cols: {
    session: "session", run: "run", soldier: "soldier", runs: "runs", state: "state",
    input: "input", output: "output", cacheRead: "cache read", cacheWrite: "cache write", total: "total",
  },
  noSession: "no session (chat, site rules)",
  noSoldier: "no soldier yet (training)",
  empty: "No tokens used yet.",
  note: "Raw token counts only. No billing.",
  monthLabel: "this month",
  monthLine: (used: string, limit: string, pct: number) => `${used} of ${limit} tokens, ${pct}%`,
  overLimit: "limit reached, AI calls stop until next month",
  overWarn: (pct: number) => `past your ${pct}% warning`,
  underWarn: (pct: number) => `under your ${pct}% warning`,
  meterLabel: "tokens used this month against the monthly limit",
  limitLink: "change limit",
  runLabel: (when: string) => `run, ${when}`,
} as const;

/** Settings (SettingsKeys.html): tabs, API keys, the one monthly limit. */
export const SETTINGS_TERMS = {
  pageTitle: "settings",
  tabsLabel: "settings sections",
  tabs: { keys: "api keys", rules: "site rules", account: "account" },
  keysHeading: "api keys",
  addKey: "add key",
  cols: { label: "label", provider: "provider", key: "key", status: "status", action: "action" },
  status: { active: "active", spare: "spare", invalid: "not accepted" },
  test: "test",
  testing: "testing",
  remove: "remove",
  removeAsk: (label: string) => `Remove the key ${label}? Orchesh stops using it at once.`,
  removeYes: "yes, remove",
  cancel: "cancel",
  removeNote: "Also revoke the key in the Anthropic console so it cannot be used anywhere.",
  keyEnds: (last4: string) => `key ending in ${last4.split("").join(" ")}`,
  newKeyHeading: "add a key",
  newKeyHelp: "Your own Anthropic key. It is tested before it is saved, stored encrypted, and only the last 4 characters are shown.",
  newKeySpare: "This will be the spare key. Orchesh uses it only when the main key fails with a key or credit error.",
  newKeyMain: "This will be the main key.",
  labelField: "label",
  keyField: "api key",
  keyHint: "Starts with sk-ant-.",
  save: "save",
  saving: "saving",
  emptyKeys: "No key yet. Add your Anthropic API key to give orders.",
  limitHeading: "limit",
  monthlyTokens: "monthly tokens",
  warnAt: "warn at (%)",
  limitHint: "One limit for all AI calls. AI calls stop for the month when it is reached.",
  limitSaved: "Limit saved.",
  keyAdded: (role: "main" | "spare") => `Key tested and saved as the ${role} key.`,
  keyRemoved: "Key removed.",
  testOk: "Anthropic accepted this key.",
  testRejected: "Anthropic did not accept this key.",
  testSpareRejected: "Anthropic did not accept this spare key. Remove it and add a new one.",
  testUnreachable: "Could not reach Anthropic. Try again.",
  addUnreachable: "Could not reach Anthropic to test the key. It was not saved. Try again.",
  addRejected: "Anthropic did not accept this key. It was not saved.",
  tooMany: "You already have a main key and a spare key. Remove one first.",
  unknownKey: "Unknown key.",
  accountHeading: "account",
  extensionHeading: "browser extension",
  extensionHelp: "Pair the Orchesh extension so the AI can work in your tab.",
  pairLink: "pair the extension",
  securityHeading: "two-step login and account",
} as const;

/** Settings › site rules (SettingsRules.html). Verdict words: allow, human ("you do it"), stop. */
export const RULES_TERMS = {
  pageTitle: "site rules",
  waitingHeading: "new site, confirm once",
  rulesHeading: "rules",
  checkHeading: "check site terms",
  cols: { site: "site", action: "action", verdict: "verdict", state: "state", since: "since", terms: "terms", change: "change" },
  verdict: { allow: "allow", human: "you do it", stop: "stop" },
  verdictFixed: "you do it, government portal",
  confirmed: "confirmed",
  waiting: "waiting for you",
  reviewNeeded: "terms changed, check again",
  proposes: (verdict: string) => `ai proposes ${verdict}`,
  ruleOn: (domain: string, action: string) => `${domain}: ${action}`,
  allowSave: "allow, save rule",
  human: "human",
  stop: "stop",
  setTo: (verdict: string, domain: string) => `set ${domain} to ${verdict}`,
  remove: "remove",
  removeAsk: (domain: string) => `Remove the rule for ${domain}? The AI asks again on the next order.`,
  removeYes: "yes, remove",
  cancel: "cancel",
  termsLink: "terms page",
  noTerms: "not stored",
  empty: "No site rules yet. A rule is saved when you confirm a new site.",
  actionAny: "everything",
  actions: { "*": "everything", read: "read pages", fill_form: "fill forms", upload: "upload files", api_call: "api-style calls" } as Record<string, string>,
  checkHelp:
    "Use this when the app did not find a site's terms page. The AI reads the page once and proposes what it may do there, quoting the terms. You confirm above.",
  govNote: "Government portals are never fetched. There you do every step yourself.",
  govFill: "Government portals follow the owner switch ORCHESH_GOV_AUTOMATION=fill. Gates and final submit stay yours.",
  unknownRule: "This rule could not be found.",
  govFixed: "Government portals stay “you do it” while the owner switch is off.",
  saved: "Rule saved.",
  removed: "Rule removed.",
  checkDone: "Proposal ready. It shows above under new site, confirm once.",
} as const;
