/**
 * All UI words in one place (F-06). Components import from here; no hard-coded labels.
 * Code names stay orchestrator / agent / subagent. Screen words follow specs/SPEC-2-ui.md §2, with D-167:
 * FINORCH / agent / skill / helper; never commander, officer, soldier, subagent, session, gate, sign, draft,
 * version or mission (terms.test.ts scans every value). The work session is not shown; where a page still
 * needs a word for it, it says "work" (D-124).
 */
import type { ENUMS } from "./enums.ts";
export const TERMS = {
  orchestrator: "FINORCH",
  agent: "agent",
  agents: "agents",
  // D-167 (owner, 6 Dec): a saved task is a "skill" on screen; code, tables and routes keep `subagent`.
  subagent: "skill",
  subagents: "skills",
  helper: "helper",
  helpers: "helpers",
  run: "run",
  runs: "runs",
  session: "work",
  gate: "your turn",
  training: "learning",
  replay: "run",
  repair: "repair",
  home: "home",
  order: "your order",
  giveOrder: "give order",
  newSession: "new work",
  startTraining: "start learning",
  uploadGuide: "upload a guide",
  showYourself: "i will show you",
  continueAfterGate: "i did it, continue",
  saveSubagent: "save",
  onMission: "running",
  stateLabel: { idle: "ready", working: "working", waiting: "your turn", blocked: "failed", done: "done" },
} as const;

/**
 * Shell words (FX3.3, FX3.4): side nav, right panel. Lowercase per plan/UI.md §5, sentence case for row titles.
 * Functions build readouts from counts and names; never from a value the user typed.
 */
/** F-24: the tagline under the FINORCH logo (owner 6 Dec 2026). The only copy of the words. */
export const TAGLINE = "THE WEB, AUTOMATED...";

export const SHELL_TERMS = {
  brand: "FINORCH",
  navLabel: "main",
  sideLabel: "navigation",
  /** M6 E1 / U4: the chat header icon that opens a new, empty chat (one chat = one agent). */
  newChat: "new chat",
  /** U4: the chat header icon that lists the previous chats. */
  previousChats: "previous chats",
  /** M9 H8: the side nav's extension row (a dot + this word). */
  extension: "extension",
  nav: {
    home: TERMS.home, agents: TERMS.agents, runs: TERMS.runs, subagents: TERMS.subagents, settings: "settings",
    // menu plan (owner, 6 Dec): activity row; U2: chats row; U10: settings and help icons at the bottom
    activity: "activity", help: "help", chats: "chats",
  },
  /** U2: the chat list beside the menu (and the header popover), and the link to all of them. */
  chatsHead: "chats",
  allChats: "all chats",
  noChats: "No chat yet. Type an order to start one.",
  /** D-rev18: a chat whose run waits for the user (a dot on its row), and the dot on the chats row of the menu. */
  waitsForYou: "waits for you",
  chatWaits: "a chat waits for you",
  /** D-165: the /chats page ("all chats"): every chat, newest first, with a search. */
  chatsPage: {
    title: "chats",
    note: "Every chat, newest first. One chat is one agent.",
    search: "search chats",
    searchButton: "search",
    noMatch: (q: string) => `No chat name has “${q}” in it.`,
  },
  open: (n: number) => `${n} open`,
  tokensThisMonth: "tokens this month",
  /** "m tok", "k tok", "tok". */
  tokUnit: (unit: "" | "k" | "m") => (unit ? `${unit} tok` : "tok"),
  keyLimit: (pct: number) => `${pct}% of key limit`,
  signOut: "sign out",
  /** Rail logo link (M4 W3). */
  brandHome: "FINORCH, home",
  /** U10: the user's avatar + name at the bottom of the menu (opens the profile section of settings). */
  profileLink: (name: string) => `profile, ${name}`,
  /**
   * D-168 / U10 (owner, 6 Dec night): settings in one place, a left list of sections like Claude and ChatGPT settings.
   * Kept here (not in SETTINGS_TERMS) while lane ui-agents edits other parts of this file.
   */
  settings: {
    sections: {
      profile: "profile", memory: "memory", sites: "sites", usage: "usage", credits: "credits", files: "files", security: "security", browser: "this browser", tasks: "tasks", api: "API",
    },
    listLabel: "settings sections",
    name: "name",
    email: "email",
    memorySearch: "search memory",
    memorySearchButton: "search",
    memoryNoMatch: (q: string) => `No rule has “${q}” in it.`,
    /** Where a remembered rule applies (Settings › Memory). */
    memoryWhere: { me: "everywhere", site: "on", subagent: `for a ${TERMS.subagent}` },
    /** CORE2-1b: Settings › Profile › saved details (the user's profile values, by name; never the value). */
    saved: {
      title: "saved details",
      note: `${TERMS.orchestrator} types these for you in any task that needs them. Details for one task stay with that task.`,
      empty: "Nothing saved yet. Details like your PAN or GSTIN show here when you save them.",
      detail: "detail",
      from: "from",
      value: "value",
      sources: { you: "you", upload: "a file", connector: "an app" },
      hidden: "hidden",
      check: "check it",
      change: "change",
      forget: "forget",
      save: "save",
      cancel: "cancel",
      newValue: (label: string) => `New value for ${label}`,
    },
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
  noKey: `Add your Anthropic API key to give orders. Saved ${TERMS.subagents} can still run.`,
  thisPage: "This page",
  notFoundTitle: "page not found",
  notFound: "This page does not exist, or it was moved.",
  goHome: "go home",
} as const;

/** Sign-in pages (SignIn.html). Field labels stay in the auth forms (their logic is kept as is). */
export const AUTH_TERMS = {
  signIn: "sign in",
  twoStep: "two-step check",
  signUp: "create your account",
  forgot: "reset your password",
  reset: "set a new password",
  orchestrator: TERMS.orchestrator,
} as const;

/** Usage (Usage.html): raw token counts, no billing, no money. */
export const USAGE_TERMS = {
  pageTitle: "usage",
  filterLabel: "filter",
  tabs: { session: `by ${TERMS.session}`, run: "by run", subagent: `by ${TERMS.subagent}` },
  cols: {
    session: TERMS.session, run: "run", subagent: TERMS.subagent, runs: "runs", state: "state",
    input: "input", output: "output", cacheRead: "cache read", cacheWrite: "cache write", total: "total",
  },
  noSession: "no work (chat, allowed sites)",
  noSubagent: `no ${TERMS.subagent} yet (${TERMS.training})`,
  empty: "No tokens used yet.",
  note: "Raw token counts only. No billing.",
  monthLabel: "this month",
  monthLine: (used: string, limit: string, pct: number) => `${used} of ${limit} tokens counted, ${pct}%`,
  /** CORE3 A3c: the limit counts a cache read as 0.1 and a cache write as 1.25; the raw total is shown beside it. */
  rawLine: (raw: string) => `${raw} raw tokens used. The limit counts a cache read as 0.1 and a cache write as 1.25.`,
  overLimit: "limit reached, AI calls stop until next month",
  overWarn: (pct: number) => `past your ${pct}% warning`,
  underWarn: (pct: number) => `under your ${pct}% warning`,
  meterLabel: "tokens used this month against the monthly limit",
  runLabel: (when: string) => `run, ${when}`,
} as const;

/** Settings (SettingsKeys.html): tabs, API keys, the one monthly limit. */
export const SETTINGS_TERMS = {
  pageTitle: "settings",
  /** loop 9.8: the one Settings page's sections (brief 2.7 + theme). */
  sections: { key: "api key", sites: "sites I allow", browser: "this browser", theme: "theme", signOut: "sign out" },
  signOutHelp: "Sign out of FINORCH in this browser.",
  addKey: "add key",
  cols: { label: "label", provider: "provider", key: "key", status: "status", action: "action" },
  status: { active: "active", spare: "spare", invalid: "not accepted" },
  test: "test",
  testing: "testing",
  remove: "remove",
  removeAsk: (label: string) => `Remove the key ${label}? FINORCH stops using it at once.`,
  removeYes: "yes, remove",
  cancel: "cancel",
  removeNote: (provider: string) => `Also revoke the key at ${provider} so it cannot be used anywhere.`,
  keyEnds: (last4: string) => `key ending in ${last4.split("").join(" ")}`,
  newKeyHeading: "add a key",
  newKeyHelp: "Your own AI provider key. It is tested before it is saved, stored encrypted, and only the last 4 characters are shown.",
  newKeySpare: "This will be the spare Anthropic key. FINORCH uses it only when the main key fails with a key or credit error.",
  newKeyMain: "This will be the main Anthropic key.",
  /** D-provider1: one key per provider (Anthropic may also keep a spare). */
  newKeyReplaces: (provider: string) => `This replaces your ${provider} key once the new one passes its test.`,
  providerField: "provider",
  recommended: "recommended",
  /** D-provider1 (owner): the warning shown whenever a provider other than Anthropic is picked or active. */
  otherProviderWarning:
    "FINORCH's prompts are tested with Anthropic only. Other providers are untested with them and may make more mistakes. Anthropic is recommended.",
  keyHints: {
    anthropic: "Starts with sk-ant-.",
    openai: "Make one in your OpenAI account under API keys.",
    gemini: "Make one in Google AI Studio under Get API key.",
    openrouter: "Make one in your OpenRouter account under Keys.",
    openai_compat: "The key your OpenAI-compatible server asks for.",
  } as Record<string, string>,
  baseUrlField: "base url",
  baseUrlHint: "The https address of the OpenAI-compatible API, for example https://api.example.com/v1.",
  modelSmallField: "model for small steps",
  modelLargeField: "model for large steps",
  modelPlaceholder: "model id from your provider's list",
  modelHint: "Type the model ids exactly as your provider lists them. Small steps are quick checks and labels; large steps read pages and plan.",
  activeHeading: "active provider",
  activeHelp: "Every AI call uses the key of this provider.",
  activeSave: "use this provider",
  activeSaved: (provider: string) => `${provider} is now the active provider.`,
  activeNoKey: (provider: string) => `Add a ${provider} key that passes its test first.`,
  activeBadge: "in use",
  labelField: "label",
  labelHint: "A name for you, for example work key.",
  keyField: "api key",
  keyHint: "Starts with sk-ant-.",
  keyMask: (last4: string) => `…${last4}`,
  save: "save",
  saving: "saving",
  emptyKeys: "No key yet. Add an AI provider key to give orders (Anthropic is recommended).",
  limitHeading: "limit",
  monthlyTokens: "monthly tokens",
  warnAt: "warn at (%)",
  limitHint: "One limit for all AI calls. AI calls stop for the month when it is reached.",
  limitSaved: "Limit saved.",
  /** D-rev23: the new limit is still at or below what this month used (waiting tasks keep waiting). */
  limitBelowUsed: (used: number) => `Limit saved, but it is still below the ${used.toLocaleString("en-IN")} tokens used this month, so tasks waiting for it keep waiting.`,
  keyAdded: (role: "main" | "spare") => `Key tested and saved as the ${role} key.`,
  keySaved: (provider: string) => `Key tested and saved for ${provider}.`,
  keyReplaced: (provider: string) => `Key tested and saved. It replaced your earlier ${provider} key.`,
  keyRemoved: "Key removed.",
  testOk: (provider: string) => `${provider} accepted this key.`,
  testRejected: (provider: string) => `${provider} did not accept this key.`,
  testSpareRejected: "Anthropic did not accept this spare key. Remove it and add a new one.",
  testUnreachable: (provider: string) => `Could not reach ${provider} to test the key. Check the address and try again.`,
  addUnreachable: (provider: string) => `Could not reach ${provider} to test the key. It was not saved. Try again.`,
  addRejected: (provider: string) => `${provider} did not accept this key. It was not saved.`,
  tooMany: "You already have a main and a spare Anthropic key. Remove one first.",
  unknownKey: "Unknown key.",
  extensionHelp: "The FINORCH extension connects by itself while this app is open in the same browser. Nothing to set up.",
  mfaHeading: "two-step login (authenticator app)",
  mfaOn: "on",
  mfaOff: "off",
  mfaOnHelp: "Each login asks for a code from your authenticator app.",
  deleteHeading: "delete my account",
} as const;

/** Settings › site rules (SettingsRules.html). Verdict words: allow, human ("you do it"), stop. */
export const RULES_TERMS = {
  pageTitle: "allowed sites",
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
  govFill: "Government portals follow the owner switch ORCHESH_GOV_AUTOMATION=fill. Your-turn steps and final submit stay yours.",
  unknownRule: "This rule could not be found.",
  govFixed: "Government portals stay “you do it” while the owner switch is off.",
  saved: "Rule saved.",
  removed: "Rule removed.",
  checkDone: "Proposal ready. It shows above under new site, confirm once.",
} as const;

/** Send / Submit with no button the code could attach (Part A of docs/plans/speed-and-send.md): words of the wait and of the refusal. */
export const SEND_TERMS = {
  /** The wait of a SUBMIT gate with no control attached: the owner presses it in the tab, or says which one it is. */
  pressInTab: "I could not find the button to press. Press it yourself in the tab, or tell me which one it is.",
  /** "send it" and no control could be found or checked (the old literal of chat/actions.ts approveClick). */
  noButton: "I don't know which button to press here. Press it yourself in the tab.",
} as const;

/** Extension start replies (FX4.4, apps/extension CONTRACT.md §3): what the chat says after a run starts. */
export const EXT_START_TERMS = {
  ok: "Started. The extension picked it up; watch it in your browser tab.",
  // Every other reply: the extension did not take the run, so the chat ends it (Chat.tsx endUnstartedRun).
  none: "Not started: the FINORCH extension did not answer in this browser. Install it or turn it on, then give the order again.",
  not_paired: "Not started: the extension is not connected yet. Reload this page, then give the order again.",
  busy: "Not started: the extension is busy with another recording. Stop that first.",
  no_hosts: "Not started: no site is allowed yet. Confirm a site rule first.",
  no_tab: "Not started: open the site in a tab the extension may use, then give the order again.",
  bad_url: "Not started: the start page is not a safe https link.",
  not_allowed_url: "Not started: the start site has no confirmed site rule. Confirm it first.",
  not_granted: "Not started: press allow for the site in the extension side panel, then give the order again.",
  open_failed: "Not started: the browser did not open the tab.",
  no_page: "Not started: open the site in a tab the extension may use.",
  no_recorder: "Not started: the recorder did not start in the tab.",
  binds_failed: "Not started: the extension could not read the value names.",
  failed: "Not started: the extension did not pick it up. Open the side panel and try again.",
  // CORE2-5 A4: the run is pinned to a tab that is closed (or on another site now); it never moves to another tab.
  tab_gone: "Not started: the tab this task works in was closed. Stop the task, then give the order again.",
} as const;

/** Home (Main.html) and Orchesh chat (Commander.html, Train.html) words (FX4.3, FX4.4). */
export const DECK_TERMS = {
  greeting: (name: string) => `how can i help${name.trim() ? `, ${name.trim().split(/\s+/)[0]!.toLowerCase()}` : ""}?`,
  lead: `Give an order. I send it to the right ${TERMS.agent}, or I learn the task with you.`,
  counts: {
    live: (n: number) => `${n} running`,
    turn: (n: number) => `${n} need you`,
    subagents: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  },
  orderPlaceholder: "Renew the LUT for ABC Traders",
  replyPlaceholder: `Reply to ${TERMS.orchestrator}`,
  /** M6 E1: the order box of an empty chat (a new chat = a new agent). */
  newChatPlaceholder: "What should this agent do?",
  /** Order box while a run waits for one value: the reply is that value (lib/chat-answer.ts). */
  answerPlaceholder: (label: string) => `Answer: ${label}`,
  answerCardPlaceholder: (runNo: string) => `Run ${runNo} waits: fill the card above`,
  answerNeeded: "A run waits for your answer. The card is at the end of the chat.",
  liveLines: "runs in progress",
  yourTurnNow: "Your turn. The card is at the end of the chat.",
  orderHint: "Enter gives the order. Shift and Enter adds a new line. Do not type PAN, Aadhaar, OTP or passwords.",
  orderEmpty: "Type an order.",
  agentAuto: `${TERMS.agent}: auto`,
  agentPick: (name: string) => `${TERMS.agent}: ${name.toLowerCase()}`,
  agentLabel: `choose the ${TERMS.agent}`,
  attachFile: "attach file",
  attachSoon: "Attach files on the work page (not here yet).",
  attached: "attached to this work",
  attachFailed: "The file was not attached. Try again.",
  /** M4 W5: the [+] button of the input bar and the small panel it opens. */
  orderMore: "attach a file or choose the agent",
  working: "working",
  /** loop 9.4: a saved subagent fits the order, but one of its sites waits for the user's allow (the card above). */
  allowSiteFirst: `Allow the site on the card above first. Then press ${TERMS.run} on it in your saved list.`,
  /** loop 9.4: the result card names where its subagent is saved. */
  savedUnder: (agent: string) => `saved under ${agent.toLowerCase()} ${TERMS.agent}`,
  routeTitle: "route of your last order",
  routeNone: "No order yet.",
  routeYou: "you",
  routeOrderGiven: "order given",
  routeBy: (by: "router" | "ai" | "code", tok: number) => (by === "router" ? "routed, 0 tok" : by === "ai" ? `routed, ${tok} tok` : "code"),
  routeAgent: (name: string) => `${name.toLowerCase()} ${TERMS.agent}`,
  routeNoAgent: `no ${TERMS.agent} yet`,
  routePicked: (subagent: string) => `picked ${subagent.toLowerCase()}`,
  routeNoSubagent: `no ${TERMS.subagent} yet`,
  routeSite: "the site",
  routeSiteNote: "in your browser",
  routeStep: (n: number) => `step ${n}`,
  subagentCount: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  trainSubagent: `train a ${TERMS.subagent}`,
  /** Home empty state (loop 8.4): mascot + up to 4 suggestion cards; a card fills the order box. */
  emptyTitle: "What should I do first?",
  suggestionsLabel: "suggestions",
  suggestSaved: (agent: string) => `saved ${TERMS.subagent}, ${agent.toLowerCase()} ${TERMS.agent}`,
  suggestExample: "example order",
  /** Saved list under the order box (loop 9.2). */
  savedTitle: `saved ${TERMS.subagents}`,
  savedAgent: (agent: string) => `${agent} ${TERMS.agent}`,
  savedHistory: "History",
  savedHistoryLabel: (name: string) => `History of ${name}`,
  exampleOrders: [
    "Renew the LUT for ABC Traders",
    "Download the GSTR-2B for last month",
    "Check the company master data on the MCA site",
    "Download Form 26AS for last year",
  ],
  chatTitle: `${TERMS.orchestrator} chat`,
  chatLog: "conversation",
  you: "you",
  meta: (who: string, time: string, extra?: string) => [who, time, extra].filter(Boolean).join(", "),
  tok: (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k tok` : `${n} tok`),
  code: "code",
  done: "Done.",
} as const;

/** Runs page (FX8.1, Runs.html). Readouts are "state, reason" (plan/UI.md §5). */
export const RUNS_TERMS = {
  pageTitle: TERMS.runs,
  filterLabel: "filter runs",
  filters: { all: "all", running: "running", your_turn: TERMS.gate, failed: "failed", done: "done" },
  filterCount: (word: string, n: number) => `${word} ${n}`,
  cols: {
    run: TERMS.run, subagent: TERMS.subagent, session: TERMS.session, state: "state", mode: "mode",
    steps: "steps", tokens: "tokens", when: "when", action: "action",
  },
  caption: "Runs, newest first",
  runLabel: (n: string) => `run ${n}`,
  newSubagent: (goal: string) => `${goal} (new)`,
  untitledTraining: "new task",
  mode: { training: TERMS.training, replay: TERMS.replay, demo: TERMS.training, prepare: "prepare + check" },
  state: {
    queued: "queued",
    running: "running",
    training: TERMS.training,
    waiting_human: TERMS.gate,
    paused: "paused",
    ready_to_submit: "your turn, submit",
    needs_repair: "needs repair",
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
  saveRun: (n: string) => `save the ${TERMS.subagent} of run ${n}`,
  empty: "No runs yet. Give an order to start one.",
  emptyFilter: "No runs in this filter.",
  giveOrder: TERMS.giveOrder,
  more: (n: number) => `Showing the newest ${n} runs.`,
  yesterday: "yesterday",
} as const;

/** Agents page (U5/U6, D-166): a chart. FINORCH on top, its agents below, an agent's skills open under it. */
export const AGENTS_TERMS = {
  pageTitle: "Agents",
  lede: `Open an ${TERMS.agent} to see its ${TERMS.subagents}. Open a ${TERMS.subagent} to run it, see its history or forget it.`,
  treeLabel: `${TERMS.orchestrator}, its ${TERMS.agents} and their ${TERMS.subagents}`,
  skillCount: (n: number) => `${n} ${n === 1 ? TERMS.subagent : TERMS.subagents}`,
  /** A ready-made task (the old library): grey until the user teaches it once. */
  notLearned: "not learned yet",
  readyTasks: (n: number) => `${n} ready ${n === 1 ? "task" : "tasks"}`,
  /** Screen-reader hint on a grey skill: what a click does. */
  startHint: "opens a new chat with the order filled in",
  state: { working: "running", waiting: "waiting on you", idle: "" },
  starting: "opening a new chat",
  startFailed: "The new chat did not open. Try again.",
} as const;

/** Subagent page (FX8.2, Soldier.html). Value names only, never values (R2, R3). No autonomy (F-09). */
export const SUBAGENT_TERMS = {
  crumb: "breadcrumb",
  title: (name: string) => `${name.toLowerCase()} ${TERMS.subagent}`,
  agentOf: (agent: string) => `${agent.toLowerCase()} ${TERMS.agent}`,
  signed: (_v: number, date: string) => `saved ${date}`,
  signatureFailed: (_v: number) => "check failed",
  noLive: "not saved yet",
  runsAvg: (runs: number, avg: string | null) =>
    `${runs} ${runs === 1 ? TERMS.run : TERMS.runs}${avg ? `, avg ${avg} tok` : ""}`,
  verifyFailed: "The saved steps failed their check (seal, hash or files). Runs of them are refused.",
  savedSteps: "saved steps",
  stepsCount: (n: number, yours: number) => `${n} steps, ${yours} yours`,
  stepsCaption: "Saved steps in order",
  export: "export",
  exportAria: "export the saved steps as a Chrome Recorder file",
  cols: { no: "no.", step: "step", page: "page", target: "target", valueFrom: "value from", who: "who" },
  label: (l: string) => `label “${l}”`,
  sessionFile: (name: string) => `file: ${name}`,
  who: { you: "you", replay: TERMS.replay },
  noSteps: "No saved steps yet.",
  gates: "your turn steps",
  gatesNote: "These steps are always yours.",
  gateAt: (kind: string, step: string) => `${kind.toLowerCase()}, step ${step}`,
  noGates: "No step needs you.",
  values: "value names",
  valuesNote: "Names the steps use. Each run takes the values from its work.",
  noValues: `This ${TERMS.subagent} types no values.`,
  lastRuns: "last runs",
  noRuns: "No runs yet.",
  versions: "saved copies",
  current: (_v: number) => "in use",
  versionWord: (v: number) => `copy ${v}`,
  versionState: { approved: "saved", draft: "not saved", retired: "retired" } as Record<string, string>,
  diff: "diff",
  diffAria: (v: number) => `show what changed in copy ${v}`,
  diffTitle: (v: number, prev: number | null) => (prev ? `changes: copy ${v} against copy ${prev}` : `changes: copy ${v}, the first`),
  diffFailed: "The stored files of this copy failed their check, so no diff is shown.",
  review: "review",
  sites: "sites",
  rules: "rules",
  noRule: "no saved rule",
  control: "control",
  run: "run",
  running: "starting",
  runFailed: "The run did not start.",
} as const;

/** Rules section of the skill page (lane rules #9, #10): the owner's failure and check rules for one skill. */
export const SKILL_RULES_TERMS = {
  title: "rules",
  note: "Write the words as the page shows them. Code looks at the page after each step and at the end, never at what you typed.",
  failureTitle: "stop rules",
  failureNote: "If the page shows this, the run stops with the outcome you name.",
  checkTitle: "end checks",
  checkNote: "At the end, the page must show each of these before the run says done.",
  none: "No rules yet.",
  addFailure: "add a stop rule",
  addCheck: "add an end check",
  remove: (n: number, kind: string) => `remove ${kind} ${n}`,
  kindFailure: "stop rule",
  kindCheck: "end check",
  text: (kind: string, n: number) => `${kind} ${n}: text on the page`,
  textFailure: "If the page shows",
  textCheck: "At the end, confirm it shows",
  role: (kind: string, n: number) => `${kind} ${n}: kind of item`,
  state: (kind: string, n: number) => `${kind} ${n}: state`,
  outcome: (n: number) => `stop rule ${n}: outcome`,
  outcomeLabel: "stop with",
  /** Screen words for the fixed role and state values (a label map of the enum, not a synonym table). */
  // shortcut: role / state words are a Record<string, string> falling back to the raw word — upgrade: type by RULE_ROLES (SHORTCUTS 326)
  roleWords: {
    textbox: "text box", combobox: "drop-down", checkbox: "tick box", radio: "choice", file: "file picker", button: "button",
    tab: "tab", link: "link", heading: "heading", error: "error message", text: "plain text",
  } as Record<string, string>,
  stateWords: { filled: "filled in", empty: "empty", error: "has an error", disabled: "greyed out" } as Record<string, string>,
  textLabel: "Page words",
  kindLabel: "Kind",
  stateLabel: "State",
  outcomeName: "Outcome",
  anyRole: "any kind",
  anyState: "any state",
  save: "save rules",
  saving: "saving",
  saved: (v: number) => `Saved as copy ${v}. Runs use it from now on.`,
  noLive: "Rules can be set once the skill is saved.",
  tooMany: (max: number) => `At most ${max} rules of each kind.`,
  failed: "The rules were not saved.",
  valueLike: (kind: string, n: number) => `${kind} ${n} looks like a personal value (a number, a PAN or an email). Rules take page words only.`,
  nothingLive: "This skill has no saved copy in use.",
  checkFailed: "The saved copy failed its check, so rules cannot be changed now.",
} as const;

/** History page of one subagent (loop 9.9, brief 2.8): runs, files, usage, steps. */
export const HISTORY_TERMS = {
  pageTitle: "history",
  title: (name: string) => `history of ${name.toLowerCase()}`,
  crumb: "breadcrumb",
  runs: "runs",
  runsCaption: (n: number) => `Newest ${n} runs`,
  noRuns: "No runs yet.",
  allRuns: "all runs",
  files: "files",
  filesNote: "Receipts, downloads and masked screenshots of these runs.",
  noFiles: "No files yet.",
  allFiles: "all files",
  usage: "usage",
  usageLine: (total: string, input: string, output: string) => `${total} tokens in all (${input} input, ${output} output)`,
  allUsage: "all usage",
  steps: "steps",
  noSteps: "No saved steps yet.",
  you: "yours",
  stepsCaption: "Saved steps in order",
} as const;

/** Save a new subagent (FX8.2, SaveSoldier.html). */
export const SAVE_SUBAGENT_TERMS = {
  pageTitle: `save the new ${TERMS.subagent}`,
  name: `${TERMS.subagent} name`,
  agentName: (name: string) => `${name} ${TERMS.agent}`,
  best: (pct: number, why: string | null) => `best match ${pct} %${why ? `, ${why}` : ""}`,
  savedSteps: "saved steps",
  gates: "your turn steps",
  values: "value names",
  noValues: "No value names.",
  save: TERMS.saveSubagent,
  saving: "saving",
  notDraft: "This is already saved or discarded.",
  notFound: "This was not found.",
  checkFailed: "The saved steps failed their check. Teach the task again.",
  agentGone: `That ${TERMS.agent} is gone. Pick another one.`,
  invalid: "Check the form and try again.",
  /** D-fixg: the result card of a learning run when a saved skill of the same site and action exists. */
  update: (name: string) => `Update ${name}`,
  saveNew: "Save as new",
  notSimilar: "That skill does not work on this site. Save it as a new skill.",
  updated: (name: string, version: number) => `Updated: ${name} (copy ${version}). The old copy is kept.`,
} as const;

/** Files page (FX8.5, Files.html). Files only; work values are never listed here (R2, R3). */
export const FILES_TERMS = {
  pageTitle: "files",
  filterLabel: "filter files",
  filters: { all: "all", uploads: "uploads", receipts: "receipts", evidence: "evidence", kept: "kept files" },
  cols: { file: "file", session: TERMS.session, run: TERMS.run, kind: "kind", size: "size", date: "date", action: "action" },
  caption: "Your files, newest first",
  kind: { upload: "upload", receipt: "receipt", download: "download", screenshot: "masked screenshot", kept: "kept file" },
  open: "open",
  download: "download",
  openAria: (name: string) => `open ${name}`,
  downloadAria: (name: string) => `download ${name}`,
  empty: "No files yet. Attach files on home.",
  emptyFilter: "No files in this filter.",
  evidenceName: (kind: string, run: string) => `${kind}, run ${run}`,
} as const;

/** Feature #8 (D-dl-ui-1): the kept-files list (run page and Files page), download and soft delete. Never file contents. */
export const STORED_FILES_TERMS = {
  title: "files",
  caption: "Files of this run",
  download: "download",
  del: "delete",
  confirm: "Delete this file?",
  confirmYes: "yes, delete",
  confirmNo: "no",
  failed: "Could not delete the file. Try again.",
  client: "client",
  noClient: "no client",
  clientLabel: "client name",
  clientSave: "save",
  clientFailed: "Could not save the client name. Try again.",
  clientAria: (name: string) => `client name of ${name}`,
  step: (s: string) => `step ${s}`,
  source: { download: "download", upload: "upload", picked: "picked" },
  downloadAria: (name: string) => `download ${name}`,
  deleteAria: (name: string) => `delete ${name}`,
  filterLabel: "client",
  filterAll: "all clients",
  show: "show",
  /** D-dl-pick-1: "or pick a kept file" on the missing-data card. */
  pick: {
    legend: "or pick a kept file",
    choose: "choose a file",
    use: "use this file",
    using: (name: string) => `Using ${name}.`,
    failed: "Could not use that file. Try again.",
    none: "No kept files yet.",
  },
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
  replayLead: `The ${TERMS.subagent} does its saved steps in your browser tab. You do every ${TERMS.gate} step.`,
  pausedLead: "The run is paused. Nothing happens in your tab until you resume.",
  newSubagent: (agent: string | null) =>
    agent ? `${agent.toLowerCase()} ${TERMS.agent}, new ${TERMS.subagent}` : `new ${TERMS.subagent}`,
  subagentVersion: (name: string, v: number | null) => (v === null ? name.toLowerCase() : `${name.toLowerCase()} v${v}`),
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
  method: { ai: "ai", you: "you", gate: TERMS.gate, replay: "saved step", cache: "saved step", rule: "rule", repair: "repair" },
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
    SETUP: "bring the browser back",
  },
  gateDo: {
    LOGIN: "Log in on the site in your tab.",
    CAPTCHA: "Solve the captcha in your tab.",
    OTP: "Type the OTP in your tab. FINORCH does not read it.",
    AADHAAR: "Do the Aadhaar check in your tab.",
    GSK: "Book or finish the service centre visit, then come back.",
    DSC: "Sign with your DSC in your tab.",
    EVC: "Enter the EVC in your tab.",
    PAYMENT: "Check the amount and pay in your tab.",
    SUBMIT: "Check the page and press submit in your tab yourself.",
    BLOCKED: "The AI could not do this step. Do this one step yourself in your tab; it is saved.",
    MISSING_DATA: "A value is missing. Add it, then continue.",
    PORTAL_DOWN: "The site is not answering. Continue when it is back.",
    SETUP: "This task is waiting for the browser or its tab. Write in its chat or press continue to go on.",
  },
  waitingLead: "The run waits for one step from you in your tab.",
  gateOff: "The AI is off for this step. Nothing is captured while it is your turn: no page snapshot, no screenshot.",
  goToTab: "go to the site tab",
  continueAfterGate: TERMS.continueAfterGate,
  reviewTitle: "check fields, then you submit",
  reviewLead: "The values are stored with this work. They are not shown here: check them in your tab. The AI never saw them.",
  filledOf: (n: number, m: number) => `${n} of ${m} filled`,
  reviewCaption: "Values this run types, by name. Values are not shown.",
  reviewCols: { name: "value name", label: "label", source: "source", state: "state", edit: "edit" },
  source: { upload: "your file", you: "you", ai_ask: "asked", connector: "a connected app" },
  fieldState: { filled: "filled", missing: "missing", fails: "filled, check fails", empty: "empty, optional" },
  edit: "edit",
  editLabel: (label: string) => `edit ${label}`,
  confirm: "all correct, i will submit",
  confirmNote: "The run hands the tab back to you. You press submit on the site yourself.",
  fixFirst: "Fix the missing or failing values first.",
  noFields: "This run types no values.",
  reviewError: "The fields of this run could not be read.",
  resultTitle: { done: "done", failed: "failed", stopped: "stopped" },
  resultWithReceipt: "done: receipt received",
  receipt: "receipt",
  noReceipt: "No receipt reference was stored for this run.",
  ended: "ended",
  subagent: TERMS.subagent,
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
  /** The run's evidence page (/runs/[id]/evidence). */
  evidencePage: {
    title: "Evidence",
    training: "Training",
    runState: (who: string, status: string) => `${who} · run ${status.replaceAll("_", " ")}`,
    masked: "Values were covered in the browser before each screenshot was taken.",
    heading: "screenshots and receipts",
    caption: "Evidence of this run, in time order",
    cols: { kind: "kind", step: "step", time: "time", hash: "sha-256 or reason", actions: "actions" },
    none: "No evidence for this run yet.",
    noReceipt: "No receipt",
    noScreenshot: "No screenshot",
    noReason: "Reason not recorded",
    view: "view",
    viewLabel: (kind: string, time: string) => `view ${kind} from ${time} (opens in a new tab)`,
  },
  saveSubagent: `save the ${TERMS.subagent}`,
  saveSubagentLead: `Learning is done. Save the ${TERMS.subagent} so the next run does these steps.`,
  status: {
    queued: "queued", running: "working", waiting_human: "your turn", paused: "paused",
    ready_to_submit: "check fields", needs_repair: "needs repair", done: "done", failed: "failed", stopped: "stopped",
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
  extensionHint: "Open the FINORCH extension side panel to follow the run.",
} as const;

/**
 * D-run1 (owner, 6 Dec 2026: "Why is this page so ugly?"): the run page as ONE card in the chat style. Plain words,
 * sentence case, one main button per state. Never a value, never a value name (`session.x`) above the details.
 */
export const RUN_CARD_TERMS = {
  back: "back to chat",
  status: {
    queued: "starting", running: "working", waiting_human: "waiting for you", paused: "paused",
    ready_to_submit: "waiting for you", needs_repair: "needs repair", done: "done", failed: "failed", stopped: "stopped",
  },
  working: {
    title: "Working in the tab",
    learnLead: "I do each step in your tab. Every step that works is saved.",
    replayLead: "I do the saved steps in your tab.",
    starting: "starting…",
    stepsSaved: (n: number, m: number | null) => (m ? `${n} of about ${m} steps saved` : `${n} ${n === 1 ? "step" : "steps"} saved`),
    stepsDone: (n: number, m: number | null) => (m ? `${n} of ${m} steps done` : `${n} ${n === 1 ? "step" : "steps"} done`),
  },
  paused: { title: "Paused", lead: "Nothing happens in the tab until you resume." },
  // 6 Dec design check: a run that waits for an answer (a value) said "Working in the tab".
  waiting: { title: "Waiting for you", lead: "Answer the question in the chat, then I go on.", button: "answer in chat" },
  yourTurn: {
    title: (site: string) => `Your turn on ${site}`,
    note: "I do not see what you type. Nothing is recorded during this step.",
  },
  review: {
    titleSend: (site: string) => `Check, then press Send on ${site}`,
    titleSubmit: (site: string) => `Check, then submit on ${site}`,
    lead: "I typed these in the tab. I never saw them.",
    fieldsLabel: "Fields I typed",
    field: { filled: "filled", missing: "empty", fails: "check it", empty: "empty, optional" },
    fixFirst: "Fill the empty fields in the tab first.",
    error: "I could not read the fields of this run.",
    none: "I typed nothing in this run.",
    handBack: "The tab is yours. Press the button after you are done.",
  },
  done: {
    title: "Done",
    receipt: (ref: string) => `Receipt: ${ref}`,
    learnt: "Every step is saved. Save the helper so next time it runs by itself.",
    noLearn: "Every step worked.",
  },
  failed: { title: "Failed", at: (step: string) => `It stopped at: ${step}.`, lead: "Steps already saved stay saved.", missing: (what: string) => `Your check found: ${what}` },
  stopped: { title: "Stopped", lead: "Steps already saved stay saved." },
  /** Lane rules #9: a run that ended by the owner's failure rule: a clean end that says the outcome, not "done". */
  ruleStop: {
    title: (outcome: string) => `Stopped: ${outcome}`,
    /** The head chip of the run page for a rule stop (not "done"). */
    status: "stopped by your rule",
    lead: "Your rule for this skill ended the run. The steps after it were not done.",
    summary: (name: string, outcome: string) => `${name}: stopped, ${outcome}. The steps after it were not done.`,
  },
  buttons: {
    goToTab: "go to tab", stop: "stop", pause: "pause", resume: "resume", takeOver: "take over", runAgain: "run again",
    tryAgain: "try again", save: "save the helper", proof: "see proof",
  },
  details: {
    summary: "details",
    site: "site",
    browser: "browser",
    extension: "extension",
    steps: "steps",
    values: "value names",
    time: "time and tokens",
    ext: { ok: "connected", connecting: "connecting…", broken: "not connected" },
    noSteps: "No steps yet.",
    /** M13.3: a saved step's small masked screenshot; click opens it larger. */
    thumb: (step: string) => `Screenshot after: ${step}`,
    thumbOpen: (step: string) => `Show the screenshot after: ${step}`,
    thumbClose: "close",
    thumbMasked: "Values on the page are covered.",
  },
  stopConfirm: "Stop this run? Steps already saved stay saved.",
} as const;

/** loop 8.5: thumbs on the result card. Reason labels follow ENUMS.feedbackReason. */
export const FEEDBACK_TERMS = {
  ask: "Did this run go well?",
  up: "Good run",
  down: "Something was wrong",
  whatWrong: "What went wrong?",
  reasons: {
    wrong_value: "Wrong value in a field",
    wrong_step: "Wrong step or button",
    stopped_early: "Stopped too early",
    too_slow: "Too slow",
    other: "Something else",
  } satisfies Record<(typeof ENUMS.feedbackReason)[number], string>,
  thanks: "Thanks. Noted for this run.",
} as const;

/** D-167: run and save messages that name a skill (moved here from the engine and actions so the word is in one place). */
/** D-rev25: a saved skill whose last 2 replays needed repair (RC-9) is learned again, never replayed a third time. */
export const RELEARN_TERMS = {
  start: (name: string) => `Re-learning ${name}: the old steps stopped working. I learn it again from the start page.`,
  ask: (name: string) => `${name}: its saved steps stopped working, and the last re-learn was not saved. Learn it again?`,
  due: (name: string) => `${name}: its saved steps stopped working (2 runs in a row needed repair). Learn it again?`,
  learnAgain: "learn again",
  stop: "stop",
  refused: "This saved task needs to be learned again: its last 2 runs needed repair. Give the order in the chat.",
  /** D-rev26: an order with no site whose action is not this chat's (and no saved skill does it). */
  whichApp: "Which app should I use?",
} as const;

/**
 * Never-stuck (D-never-stuck): the card a run posts when the act guard or the progress watchdog stops it. Each line names
 * what the run was trying and what blocked it, from the real state (the last act's own reason, the last refusal code, the
 * host). Short lines: a your_turn card shows up to 6 lines of 120 characters. No value ever goes in (`doing` is the act's
 * reason, which never holds one, R2).
 */
export const NEVER_STUCK_TERMS = {
  /** What blocked the act, from the extension's last refusal code (or none). */
  blocker: (failure: string | undefined, host: string | undefined): string => {
    if (failure === "open_not_allowed" || failure === "open_not_granted") return `the extension kept refusing to open ${host ?? "the site"}`;
    if (failure === "paused" || failure === "taken_over" || failure === "human_step") return "the extension kept saying the run is paused";
    if (failure === "gate") return "the extension kept holding a step for you that the app had already closed";
    if (failure === "timeout" || failure === "lost") return "the page gave no answer";
    if (failure === "no_page" || failure === "snapshot_failed" || failure === "tab_gone") return "the site tab could not be read";
    if (failure && failure !== "no_effect") return `it kept failing (${failure.replace(/_/g, " ")})`;
    return "the page did not change";
  },
  repeat: (doing: string, n: number, blocker: string) => `I tried "${doing}" ${n} times and ${blocker}.`,
  noProgress: (n: number, doing: string, blocker: string) => `${n} actions in a row changed nothing. Last: "${doing}": ${blocker}.`,
  refusals: (n: number, blocker: string) => `The extension refused ${n} actions in a row: ${blocker}.`,
  watched: (min: number) => `I watched the page for ${min} minutes and it did not change.`,
  hardCap: (n: number) => `I stopped after ${n} actions without finishing the task.`,
  silent: (min: number) => `Nothing happened for ${min} minutes: the ${TERMS.orchestrator} extension did not answer.`,
  stalled: (min: number, doing: string, blocker: string) => `No step was done in ${min} minutes. Last: "${doing}": ${blocker}.`,
  /** The second line: what the owner can do. */
  next: "Check the site tab, then press done to try again, or stop the run.",
  nextSilent: `Check that the ${TERMS.orchestrator} extension is on and the site tab is open, then press done, or stop the run.`,
  /** The extension's copy of the run's phase is old (it refused acts as "paused" while the run runs). */
  stalePhase: "The extension still showed this run as paused.",
} as const;

export const SKILL_MSG_TERMS = {
  /** Fix allow-loop: the app allows the site but the extension keeps refusing to open it (it never learned the new rule). */
  extensionCouldNotOpen: (host: string) => `The extension could not open ${host}. Reload the FINORCH extension, then press Continue.`,
  notFound: `${TERMS.subagent[0]!.toUpperCase()}${TERMS.subagent.slice(1)} not found.`,
  noSavedToRunAgain: `This run has no saved ${TERMS.subagent} to run again.`,
  imported: `Imported ${TERMS.subagent}`,
  integrityFailed: `This saved ${TERMS.subagent} failed its integrity check.`,
  recordingNotSaved: `The recording could not be turned into a ${TERMS.subagent}. Record again.`,
  /** Screen-reader name of a skill circle ("LUT skill, GST agent"). */
  circleLabel: (acronym: string, agent?: string) => `${acronym} ${TERMS.subagent}${agent ? `, ${agent}` : ""}`.trim(),
  siteVisited: `site the ${TERMS.subagent} visits`,
  olderAnswer: `An older answer. Open the ${TERMS.subagent} page for details.`,
  noRetry: `This run has no ${TERMS.subagent} to retry.`,
  demoNoSteps: `The recording had no steps, so there is no ${TERMS.subagent} to save.`,
  newName: `New ${TERMS.subagent}`,
  /** A short name made longer: "<name> skill". */
  nameWithWord: (name: string) => `${name} ${TERMS.subagent}`,
  checkFailed: `This ${TERMS.subagent}'s saved steps failed their check, so the run did not start. Save the ${TERMS.subagent} again.`,
  offSite: (host: string) =>
    `the tab is on ${host}, a site this ${TERMS.subagent} does not use and that has no confirmed rule. Confirm the site rule, then resume`,
  learnedNothing: `Training ended before any step was saved, so there is no ${TERMS.subagent} to save.`,
  notTurned: `The saved steps could not be turned into a ${TERMS.subagent}. Stop the run, or resume to try again.`,
  hasSaved: `This run has a saved ${TERMS.subagent}: use its field review.`,
  /** D-rev23: a replay whose page did not answer for minutes (A1 could-not-open SETUP wait). */
  pageLost: "The page of this task did not answer for several minutes. Check its tab (reload it or open the page), then press done.",
  /** D-core2-5g: one line in the chat when a run that waited for a fix in Settings goes on by itself. */
  setupFixed: { key: "Your API key works now, so this task goes on.", limit: "Your monthly token limit is higher now, so this task goes on." },
  /** CORE2-3 (RC-8): a replay found a changed control again and saved it as the next version. */
  healed: (steps: number) =>
    `The page had changed, so I found ${steps === 1 ? "one step" : `${steps} steps`} again and updated this ${TERMS.subagent}: the next run uses it.`,
} as const;

/** Menu plan (owner, 6 Dec 2026): the help page and the recorder import (U3: no your-turn page; D-166: no library page). */
export const PAGES_TERMS = {
  /** M14.2: import a Chrome DevTools Recorder file (only steps with an aria name are kept). */
  importTitle: "import a recording",
  importNote: "A Chrome Recorder file (.json). FINORCH keeps the named steps; you check and save them.",
  importPick: "choose file",
  importLabel: "Choose a Chrome Recorder file to import",
  importBad: "This file is not a Chrome Recorder recording.",
  importTooBig: "This file is too big: 1 MB at most.",
  importNoSteps: "No step in this file has an aria name, so there is nothing to keep.",
  importNoSite: "This file opens no https page, so FINORCH does not know the site.",
  importFailed: "The steps in this file could not be saved. Try another file.",
  importCardNote: (left: number) =>
    `Imported from a Chrome Recorder file.${left ? ` ${left} step(s) with no aria name were left out.` : ""}`,
  /**
   * Ready-made tasks (the old library, D-166): grey "not learned yet" skills under their agent on the Agents chart.
   * `agent` names the agent they sit under. The order text is a template: words in [brackets] are for the user to replace.
   */
  library: [
    { code: "GST", agent: "GST", name: "GST registration", note: "New GST number on the GST portal, up to the ARN.", order: "Register [client name] for GST on the GST portal" },
    { code: "LUT", agent: "GST", name: "LUT filing", note: "Yearly export letter (LUT) on the GST portal.", order: "File the LUT for [client name] for this year on the GST portal" },
    { code: "R1", agent: "GST", name: "GSTR-1", note: "Monthly sales return on the GST portal.", order: "Prepare GSTR-1 for [client name] for [month] on the GST portal" },
    { code: "R9", agent: "GST", name: "GSTR-9", note: "Yearly GST return on the GST portal.", order: "Prepare GSTR-9 for [client name] for [year] on the GST portal" },
    { code: "R9C", agent: "GST", name: "GSTR-9C", note: "Yearly GST reconciliation on the GST portal.", order: "Prepare GSTR-9C for [client name] for [year] on the GST portal" },
    { code: "TDS", agent: "TDS", name: "TDS challan", note: "Fills the TDS challan. You make the payment.", order: "Fill the TDS challan for [client name] for this month" },
    { code: "ITR", agent: "Income tax", name: "Income tax return status", note: "Opens the income tax portal and checks the return status.", order: "Check the income tax return status of [client name]" },
    { code: "ROC", agent: "MCA", name: "Company master data", note: "Looks up a company on the MCA portal.", order: "Look up the master data of [company name] on the MCA portal" },
    { code: "LLP", agent: "MCA", name: "LLP registration", note: "New LLP on the MCA portal, up to the form filing.", order: "Register the LLP [LLP name] on the MCA portal" },
  ],
  helpTitle: "help",
  helpSteps: [
    { head: "1. Give an order", text: "Type what you want in plain words, for example: register a client for GST." },
    { head: "2. FINORCH works in your tab", text: "It opens the site in your browser and does the steps. Each step that works is saved." },
    { head: "3. Your turn", text: "Login, captcha, OTP, Aadhaar, DSC, EVC, payment and the final submit are always yours. FINORCH waits, then goes on." },
    { head: "4. Next time, one click", text: `The saved ${TERMS.subagent} runs the same steps again. It asks the AI only when the page changed.` },
  ],
  helpExtension: "The FINORCH extension must be on in this browser. It connects by itself while this app is open.",
  helpValues: "The AI never sees your values. It only names them; code types them into the page.",
} as const;

/**
 * Lane rules #11: the run's audit trail (timeline on the run page, the HTML / PDF file, the retention setting).
 * Names and labels only: a value shows as its name (session.x), never as the value.
 */
const TRAIL_OUTCOMES: Record<string, string> = {
  ok: "Done",
  failed: "Failed",
  repaired: "Fixed by AI",
  human: "You did it",
  gate: "Waiting for you",
  check_failed: "Check failed",
  rule_stop: "Stopped by your rule",
};

/** Plain words for the fixed action codes the trail writer uses (a label per code, not a matcher). */
const TRAIL_ACTIONS: Record<string, string> = {
  OPEN: "Open page",
  CLICK: "Click",
  TYPE: "Type",
  SELECT: "Choose",
  UPLOAD: "Upload file",
  SCROLL: "Scroll",
  WAIT: "Wait",
  GATE: "Your turn",
  CHECK: "End check",
  RULE_END: "Stop rule",
  STEP: "Step",
};

export const TRAIL_TERMS = {
  title: "Run trail",
  heading: "Trail",
  empty: "No steps logged yet.",
  noValues: "Values show only as their names. Nothing you typed is kept here.",
  runLine: (id: string, status: string) => `Run ${id}, ${status}`,
  madeLine: (at: string) => `Made ${at}`,
  colNo: "No",
  colTime: "Time",
  colAction: "Action",
  colTarget: "Target",
  colValue: "Value name",
  colOutcome: "Outcome",
  colMs: "Took",
  colNote: "Note",
  /** Display words of the fixed outcome codes the trail writer uses (a label per code, not a matcher). */
  outcome: (code: string) => (TRAIL_OUTCOMES[code] ?? code.replace(/_/g, " ")),
  /** Display words of the fixed action codes; an unknown code shows lowercased with spaces. */
  action: (code: string) => (TRAIL_ACTIONS[code] ?? code.toLowerCase().replace(/_/g, " ")),
  downloadHtml: "Download as page",
  downloadPdf: "Download as PDF",
  retention: {
    heading: "Run trail",
    label: "Keep the trail of each run for",
    help: "The trail lists each step with its target and outcome. It never holds what you typed. It is deleted with its run.",
    days: (n: number) => `${n} days`,
    withRun: "only while the run exists",
    saved: "Saved.",
    failed: "Could not save. Try again.",
  },
} as const;

/** D-free (8 Dec 2026): the one switch on Settings › Profile. Words only; the rule is lib/policy.ts. */
export const FREE_TERMS = {
  heading: "Free mode",
  toggle: "Free mode: FINORCH does not ask before repeats and new sites",
  help: "On: FINORCH repeats a task as often as you say, allows new sites by itself and skips the check of the values before a send. Off: it asks before each of these. When FINORCH stops before a send or a submit is set by \"Stop before final submit\" below. You still press Pay and Confirm order, do the captcha, the OTP, the card number, the PIN and the signing.",
  saved: "Saved.",
  failed: "Could not save. Try again.",
} as const;

/** D-stop (15 Dec 2026): Settings › Security › Saved logins (host, user name, a write-only password). Words only; the rule is lib/saved-logins.ts. */
export const SAVED_LOGIN_TERMS = {
  heading: "Saved logins",
  help: "FINORCH fills these on the site's login page and presses Login when the page asks for no captcha or OTP. The password is stored encrypted and never shown again.",
  none: "No saved logins yet.",
  noUser: "(no user name)",
  host: "Site (for example portal.example.com)",
  username: "User name",
  password: "Password",
  save: "Save login",
  delete: "Delete",
  saved: "Saved.",
  forgotten: "Deleted.",
  fillAll: "Fill in the site, the user name and the password.",
  badHost: "That does not look like a site address.",
  failed: "Could not save. Try again.",
} as const;

/** D-stop (15 Dec 2026): code filled the saved login and pressed Login (a plain login page: no captcha, no OTP). Never a value. */
export const LOGIN_PRESS_TERMS = {
  pressed: (site: string) => `I filled your saved login and pressed Login on ${site}.`,
} as const;

/** D-stop (15 Dec 2026): the "Stop before final submit" switch on Settings › Profile. Words only; the rule is lib/stop-policy.ts. */
export const STOP_FINAL_TERMS = {
  heading: "Stop before final submit",
  toggle: "Stop before final submit",
  help: "Stops before the final filing submit on government and bank sites. Payments and digital signing always wait for you. On other sites FINORCH presses Send and Submit by itself. If your order says \"submit it\" or \"click send\", FINORCH presses it there too.",
  saved: "Saved.",
  failed: "Could not save. Try again.",
} as const;

/** D-cloudrun6: Settings › Tasks: where tasks run, and staying signed in on the live browser (per site, default off). */
export const TASK_SETTINGS_TERMS = {
  whereHeading: "Where tasks run",
  whereHelp: "Your own Chrome uses the FINORCH extension and the logins you already have. The FINORCH live browser runs on our server; you watch it on the task page and can take over at any time.",
  ask: "Ask me every time",
  myChrome: "My Chrome",
  live: "FINORCH live browser",
  keepHeading: "Stay logged in on the live browser",
  keepHelp: "Off for every site unless you add it here. For a site you add, FINORCH keeps that site's login after a live task, locked with your vault key, so the next live task starts logged in. Remove the site to forget it.",
  keepNone: "No site. Every live task starts logged out.",
  keepAdd: "Add site",
  keepSite: "Site",
  keepRemove: "Remove",
  badSite: "Type a site such as example.com.",
  tooMany: "You can keep at most 20 sites.",
  saved: "Saved.",
  failed: "Could not save. Try again.",
} as const;

/** Feature #12: password managers as login sources (Settings › Security). */
export const PWMGR_TERMS = {
  heading: "Password managers",
  help: "Connect Bitwarden or 1Password. When a site asks you to sign in, FINORCH finds the login saved for that site and code fills the user name and password. The AI never sees them. You still type the captcha and the OTP.",
  connect: "Connect",
  test: "Test",
  disconnect: "Disconnect",
  connected: "Connected",
  broken: "Not working: test or connect again",
  notConnected: "Not connected",
  winsHeading: "Which one fills a login first",
  winsVault: "FINORCH saved passwords first",
  winsPm: "Password manager first",
  winsHelp: "If the first has no login for the site, the other one is used.",
  saved: "Saved.",
  testOk: "It works.",
  disconnected: "Disconnected. The token is deleted.",
  fields: {
    bwBaseUrl: "Vault server address (bw serve)",
    bwSecret: "Proxy secret (needed unless bw serve runs on this computer)",
    opServer: "Connect server URL",
    opToken: "Connect token",
    opVault: "Vault id (empty = every vault)",
  },
  why: {
    bad_input: "Check the address and the token.",
    unauthorized: "The password manager refused the token, or the vault is locked.",
    unreachable: "The password manager did not answer. Check the address.",
    bad_answer: "The password manager gave an answer FINORCH did not understand.",
    not_found: "Not found.",
  },
} as const;

/**
 * #14 (D-wf1): the email and web-address blocks of a workflow. Words only; the rules are lib/workflows/{email,http,targets}.ts.
 * The ask card tells the OWNER who gets it (second line); the brain reads only the first line (brain/context.ts cardLine).
 */
/** #5 WORKFLOWS (D-wf1): words of the chat trigger and the run page. "skill" is the word for a saved task. */
/**
 * D-integ-review2 (closes SHORTCUTS 378): the owner's way out of a government run that ended before the owner's own Submit. One
 * code-built card in the run's chat; the API says "needs the owner" until one of the two buttons is pressed.
 */
export const GOV_SUBMIT_TERMS = {
  card: (name: string) => `**${name}** ended on a government portal before its final Submit. The Submit is yours: FINORCH did not press it.`,
  ask: "Did you submit it on the portal?",
  submitted: "I submitted it",
  nothing: "Nothing to submit",
  answeredSubmitted: "Noted: you submitted it.",
  answeredNothing: "Noted: there was nothing to submit.",
  closed: "This was already answered.",
  /** D-integ-review3: the run is still going: answer when it has ended. */
  notEnded: "The run is still going. Answer this once it has ended.",
} as const;

export const WORKFLOW_TERMS = {
  heading: "Workflows",
  started: (name: string) => `Started your workflow “${name}”. Open Workflows to see each step as it runs.`,
  notStarted: (name: string, why: string) => `Could not start your workflow “${name}”${why ? `: ${why}` : "."}`,
  blockStates: { pending: "waiting its turn", running: "running", waiting_owner: "waiting for you", done: "done", failed: "failed", skipped: "not run" },
  runStates: { running: "running", waiting_owner: "waiting for you", done: "done", failed: "failed", stopped: "stopped" },
  stop: "stop",
  queued: "Run queued. It starts in the FINORCH browser, or open the run to start it in your browser.",
  /** D-integ-final-2 / D-integ-review1: a government skill run ended before the owner's own Submit: the workflow waits here. */
  submitOwed: "The government Submit is yours and was not done in the run, so the workflow waits here. Submit it on the portal, then press “I submitted it” in the chat (or “Nothing to submit”). The workflow then goes on.",
} as const;

/** D-integ-wf: notes of the loop and extract blocks on the run page (names, counts and column numbers only, never a value). */
export const WORKFLOW_BLOCK_TERMS = {
  loopNeedsFile: (name: string) => `A loop goes over a table file (file.x), not ${name}. Save the list as a file first (an extract block).`,
  loopNoOutputs: "A loop block cannot hand values on to later blocks yet. Remove its outputs.",
  loopNoItemInput: (item: string) => `No input of this block takes ${item}, so the rows would not reach the skill.`,
  loopOneItemInput: (item: string) => `Only one input of this block can take ${item}.`,
  loopNoColumn: (item: string) => `The table has more than one column, and no column is named like ${item}. Name one column like it, or keep one column.`,
  loopRows: (total: number) => `Going over ${total} rows, one at a time.`,
  loopRow: (no: number, total: number) => `Row ${no} of ${total} started.`,
  loopDone: (total: number) => `All ${total} rows are done.`,
  loopSomeFailed: (failed: number, total: number) => `${failed} of ${total} rows did not finish.`,
  loopStopped: "The list was stopped.",
  loopNotStarted: (why: string) => `A row could not start: ${why}`,
  noFile: (name: string) => `The file ${name} is missing.`,
  notTable: (name: string) => `The file ${name} is not a table. Use a CSV or Excel (.xlsx) file.`,
  extractOneValue: (name: string) => `${name} holds one value, but the table has more than one cell. Save it as a file (file.x) instead.`,
  extractedTable: (rows: number, cols: number) => `Saved a table of ${rows} rows and ${cols} columns.`,
  extractedValue: "Saved the value.",
} as const;

export const EMAIL_HTTP_TERMS = {
  emailNew: (label: string) => `Send the email "${label}" to a new address?`,
  emailAsk: (label: string) => `Send the email "${label}"?`,
  httpNew: (label: string) => `Call a new web address for "${label}"?`,
  httpAsk: (label: string) => `Call the web address for "${label}"?`,
  to: (list: string) => `To: ${list}`,
  address: (url: string) => `Address: ${url}`,
  rememberYes: "Yes. FINORCH remembers it for this workflow.",
  yes: "Yes",
  no: "No",
  answeredYes: "Yes. Going on.",
  answeredNo: "No. That step will not run.",
  closed: "This question is closed.",
  // notes on the run page (never a value)
  noMail: "No mail is connected. Connect Gmail or Outlook first.",
  noValue: (name: string) => `There is no value for ${name}.`,
  badAddress: (name: string) => `The value for ${name} is not an email address.`,
  newline: (name: string) => `The value for ${name} has a line break, so it was not used.`,
  valueInText: "The text holds a real value. Use its name in { } instead.",
  noFile: (name: string) => `There is no file for ${name}.`,
  tooBig: "The files are too big to send.",
  secretName: (name: string) => `${name} is a secret. It is never sent.`,
  sent: "Sent.",
  sending: "Sending.",
  notSure: "This may have been sent already. Check before you send it again.",
  notSent: "It was not sent. Run the workflow again.",
  stoppedWhileSending: "You stopped this workflow while it was sending. This may have been sent already. Check before you send it again.",
  sentBeforeStop: "Sent. You stopped the workflow while it was sending, but it had already gone out.",
  called: (status: number) => `Called. The website answered ${status}.`,
  httpFailed: (status: number) => `The website answered ${status}.`,
  httpNoAnswer: "The website did not answer.",
} as const;

/**
 * D-158 (P5b): keep files the site downloads during a run as evidence. Settings toggle (Settings › this browser),
 * the extension's small grant window, and the evidence page rows.
 */
export const DOWNLOADS_TERMS = {
  toggle: "Keep files the site downloads as evidence",
  help: "During a run, a file the site downloads (PDF, image, CSV, Excel or ZIP, up to 10 MB) is saved with that step. The AI sees only its name.",
  on: "on",
  off: "off",
  checking: "Checking the extension…",
  asking: "Answer the browser's question in the small FINORCH window.",
  turnedOn: "On. Files the site downloads during a run are kept.",
  turnedOff: "Off. Downloaded files are not kept.",
  refused: "The browser did not allow it. Nothing changed.",
  noExtension: "Open this page in the browser that has the FINORCH extension to change this.",
  failed: "Could not reach the extension. Try again.",
  grant: {
    title: "Keep downloaded files",
    text: "FINORCH asks the browser to let it see the files a site downloads while a run is on. The browser asks you next.",
    allow: "allow",
    notNow: "not now",
    done: "Done. You can close this window.",
  },
  evidence: {
    file: "File",
    noFile: "File not kept",
    open: "open",
    openLabel: (name: string, time: string) => `open ${name} from ${time} (opens in a new tab)`,
    reasons: {
      file_type: "The site downloaded a file of a type that is not kept",
      file_size: "The downloaded file was bigger than 10 MB",
      file_unread: "The downloaded file could not be read again from the site",
    },
  },
} as const;

/** U11 (D-170): talk instead of typing. The mic button in the order box and its one status line. */
export const VOICE_TERMS = {
  /** The mic button's one name in every state (the state is aria-pressed / aria-busy). */
  label: "voice input",
  talk: "Talk instead of typing",
  loading: (pct: number | null) => `Getting the voice model ready…${pct === null ? "" : ` ${Math.round(pct)}%`}`,
  firstTime: "First time only: the voice model downloads once and stays in this browser.",
  listening: "Listening… Press the mic again to stop.",
  finishing: "Writing your last words…",
  heardNothing: "I heard nothing. Press the mic and talk.",
  errors: {
    blocked: "The browser blocked the mic. Allow the mic for this site (the icon in the address bar), then try again.",
    nomic: "No mic found. Connect a mic and try again.",
    unsupported: "This browser cannot record here. Type the order instead.",
    model: "The voice model did not load. Check the internet and try again.",
    failed: "The mic stopped. Try again.",
  },
} as const;

/** CORE2-6 (D-live1): which build runs. App BuildBadge and the extension side panel footer. */
export const BUILD_TERMS = {
  build: "build",
  noGit: "no git",
  started: (time: string) => `started ${time}`,
  restartNeeded: "server runs older code: restart needed",
  restartShort: "restart needed",
  newer: "A newer FINORCH is running.",
  reload: "reload",
  ext: "extension",
  app: "app",
  appUnreachable: "app not reachable",
  updateExt: (min: string) => `update the extension (the app needs ${min} or newer)`,
} as const;

/**
 * CORE2-2 (D-core2-2a): the controller's one reply per user message (apps/web/src/lib/controller/handle.ts). `done`:
 * the line after an action worked (the brain's own words replace it when the model gave some). Plain words, no code
 * words; a reply never promises what did not happen.
 */
/** M6 E4 / RN-4: an old "your other chat is still working" card (no longer written, CORE2-2): its words and [go to it]. */
export const OTHER_CHAT_TERMS = { busy: "Your other chat is still working: ", go: "go to it" } as const;

/** Feature #7 (D-ext4): the extract result card's words. The file name and counts come from code (never a cell value). */
export const EXTRACT_TERMS = {
  download: "Download",
  /** Run 3: the card shows the values it read (one row: a fact the order asked for), each beside its page label. */
  answer: "Here is what the page shows:",
  /** Live run 4: the row code picked for "who owes the most" (the column's page label, never a value). */
  answerPick: (header: string, want: "max" | "min" | "first") => (want === "first" ? `The first ${header}:` : `The row with the ${want === "max" ? "highest" : "lowest"} ${header}:`),
  done: (rows: number, pages: number, name: string) => `Saved ${rows} ${rows === 1 ? "row" : "rows"} from ${pages} ${pages === 1 ? "page" : "pages"} to ${name}.`,
  checked: "No problems found in the data.",
  problems: "Please check these before you use the file:",
  repaired: "The page had changed, so I matched the columns again by their names.",
  cut: "The page had more rows than I can read; the rest was left out.",
  captionChanged: (from: string, to: string) => `The table is now called "${to}" (it was "${from}"). Please check that it is the one you want.`,
  firstPage: "I only read the first page, because this check does not press buttons. Later pages are missing.",
  nextFailed: "I could not press the next-page button, so later pages may be missing.",
  maxPages: "I stopped at the page limit; later pages may be missing.",
  limit: "The file reached the row limit; the rest was left out.",
  startedLate: "The first pages could not be read again after the connection dropped; this file starts later.",
} as const;

/**
 * D-r15 (live run 14): the AI account that holds this app's key has no credit left (call.ts `no_credit`). Plain and calm:
 * no code tag, no "try again later" (waiting does not help; the owner adds credit). `run` ends with the run card's own
 * button word; `stopFact` is the chat's reason line for a run that waits on it.
 */
export const AI_CREDIT_TERMS = {
  chat: "The AI account has no credit left, so I cannot work right now. Add credit to the Anthropic account that holds this app's key, then try again.",
  run: "The AI account has no credit left, so I cannot work right now. Add credit to the Anthropic account that holds this app's key, then press done.",
  stopFact: "Why it stopped: the AI account has no credit left. The user adds credit to the Anthropic account that holds this app's key, then presses done. Trying again before that does not help.",
} as const;

/**
 * Credits (credits plan, D-credits): FINORCH's own credits (not the AI account's credit above). Plain words, numbers only.
 */
export const RUN_CREDITS_TERMS = {
  /** A run that cannot start: its hold is more than the balance (the start error, code NO_CREDITS). */
  noStart: (need: number, have: number) =>
    `This task needs about ${need} credits set aside, and you have ${Math.max(0, have)}. It did not start. See Settings > Credits.`,
  /** At 90% of the hold: the run waits (SETUP, cause ~setup:credits); done sets more aside and goes on. */
  ask: (used: number, held: number, more: number) =>
    `This task has used ${used} of the ${held} credits set aside for it. It needs about ${more} more credits. Go on? Press done to set ${more} more aside, or stop the task.`,
  /** Done at that wait, but the balance does not cover the next part. */
  noMore: (more: number, have: number) =>
    `This task needs ${more} more credits to go on, and you have ${Math.max(0, have)}. Stop the task, or press done once you have more credits.`,
  /** The brain's one line for that wait. */
  stopFact: "Why it stopped: the task used most of the credits set aside for it. The user presses done to set more aside, or stops the task.",
} as const;

/** Credits plan: Settings > Credits (balance, plan, history, the stop-above setting). No payments yet (D6). */
export const CREDITS_PAGE_TERMS = {
  pageTitle: "Credits",
  balanceHeading: "credits",
  balanceLabel: "credits you can use",
  heldLine: (n: string) => `${n} more are set aside for tasks that are running.`,
  planLine: (name: string, credits: string) => `${name} plan: ${credits} credits each month.`,
  resetLine: "Plan credits come each month. Unused plan credits carry over for up to 2 months.",
  offNote: "Credits are not counted yet: no task is charged. This page shows what each task would use once they are.",
  ownKeyNote: "Tasks that use your own AI key cost no AI credits.",
  buy: "buy credits",
  buyNote: "Payments are not set up yet. You cannot buy credits for now.",
  historyHeading: "history",
  historyEmpty: "No credits used or added yet.",
  cols: { when: "when", what: "what", amount: "credits" },
  kinds: {
    grant: "plan credits", topup: "credits bought", reserve: "set aside for a task", release: "returned from a task",
    charge: "used by a task", refund: "refund", expire: "expired",
  },
  taskLink: "task",
  historyNote: (shown: number) => `The newest ${shown} lines. This list cannot be changed.`,
  stopHeading: "stop a task above",
  stopLabel: "credits",
  stopHint: "A task stops and asks you before it uses more than this. You can then let it go on.",
  saved: "Saved.",
  save: "save",
  saving: "saving…",
  failed: "Something went wrong. Try again.",
  checkField: "Check the field below.",
} as const;

export const CONTROL_TERMS = {
  /** D-rev28: words for a live run whose task is not known: never handed to the run on a guess. */
  whichTask: (name: string) => `Is this for the running ${name} task, or a new task?`,
  /** D-rev33: the which-task question when the words look like a secret or personal data: no buttons carry them. Value-blind. */
  sayAgainNoSecret: "Please say it again without the secret (I type secrets from your saved values).",
  /**
   * CORE3 A3: the brain could not answer. One honest line that names the reason in plain words, chosen by the AiError
   * code. Never the which-task question; the user's words never go to the run on a failed call.
   */
  thinkFailed: {
    cap_run: "I hit this task's token limit, so I cannot answer now. Raise the limit in Settings.",
    cap_month: "I hit your monthly token limit, so I cannot answer now. Raise it in Settings.",
    cap_brain: "I used my chat budget for today, so I cannot answer now. Try again tomorrow.",
    cap_turns: "I used all my tries for this step, so I cannot answer now.",
    no_key: "I have no AI key to use. Add one in Settings.",
    api: "The AI service did not answer. Say it again in a moment.",
    api_rejected: "The AI service refused my request. Check your key in Settings.",
    no_credit: AI_CREDIT_TERMS.chat,
    cap_credits: "This task used most of the credits set aside for it. Press done on its card to set more aside, or stop it.",
    invalid_output: "The AI service gave me an answer I could not use. Say it again.",
    pii_blocked: "I did not send that to the AI: it looks like personal data.",
    other: "I could not think about that just now. Say it again in a moment.",
  } as Record<string, string>,
  forThisTask: "for this task",
  newTask: "new task",
  done: {
    start: "On it.",
    new_chat: "I started it in a new chat. This task goes on here.",
    park_and_start: "I paused this task and started the new one. I ask you to go back to it after.",
    check_step: "I checked the page. Going on.",
    check_wait: "I checked the page. Going on.",
    redo_step: "I do the last step again.",
    refill_login: "I filled the login again. Type the captcha and press Login in the tab.",
    reask: "Here is the question again.",
    start_again: "I start it again.",
    steer: "Got it. I use this from the next step.",
    keep_hint: "Got it. I use this after your step.",
    hint_retry: "Got it. I try again with your words.",
    stop: "Stopped.",
    pause: "Paused. Say resume when you want me to go on.",
    resume: "Going on.",
    resume_check: "Going on. I check the page first.",
    resume_retry: "Going on. I do the last step again.",
    approve_click: "Clicking it.",
    confirm_review: "Thanks. Next I ask you before I click Send.",
    decline: "OK, I will not click it.",
    answer: "Thanks. Going on.",
    say: "OK.",
    summary: "This task has ended.",
    run_again: "I run it again with the same details.",
    heal: "I try that step again.",
    repair_note: "Thanks. I keep how you did it for next time.",
    keep_rule: "Keep this as a rule for next time? Press keep this on the card.",
    save_skill: "Saved.",
    end_recording: "I stopped watching. I make the steps from what you did.",
    record_again: "Show me again. I watch from the start.",
    step_by_you: "Marked as done by you. Next step.",
    show_copy_card: "Here are the values to copy again.",
  },
  /** An action that could not run now (the effect said no and gave no words). */
  failed: "I could not do that now.",
  /** The model gave no answer (no key, cap, network). */
  /** REVIEW / ENDED: the run's end in one line (never "Run not found"). */
  endDone: (name: string) => `The task ${name} is done. Its summary is on the result card above; name it and press Save to keep it.`,
  endStopped: (name: string) => `The task ${name} was stopped by you before the end.`,
  endFailed: (name: string) => `The task ${name} stopped with a problem before the end. Say "try again" to run it again.`,
  noThink: "I could not think about that just now. Please say it again in a moment.",
  /** A disallowed intent: what the user can do now instead (`can` = the allowed intents in plain words). */
  notNow: (can: string) => `I cannot do that now. You can ${can}.`,
  /**
   * D-rev19: 1-2 unknown words while a login / code / payment step waits: maybe the secret itself, so not kept, not
   * passed on, and nothing closes. The buttons under it: [done] and [stop] (`buttons`).
   */
  typeOnPage: "I did not keep that, in case it is a password or code. Type it in the site tab, then say done or press done.",
  /**
   * CORE2-2f (CORE2-4 wait postcondition): [done] or a typed done, but the page does not show the wait done yet. One short
   * line by the wait kind; value-blind (never a value, a name or a code). Nothing closes; the user may press again.
   * `gate` = the open gate's kind (SUBMIT, LOGIN, OTP, CAPTCHA, PAYMENT ...) or null.
   */
  waitNotDone: (gate: string | null, wait: string | null, label?: string, noCheck?: boolean): string => {
    if (wait === "review") return "I do not see it sent yet. Press \"I pressed Send\" on the card after you send it.";
    // `label` = the button the Yes card names (Send, Submit ...); none = no [Yes] to press.
    // `noCheck` = the page can show nothing about this step (no postcondition): sending by hand cannot be told, so only [Yes].
    if ((gate === "SUBMIT" || wait === "approve") && noCheck && label) return `I cannot see from the page whether it was sent. Press Yes and I click ${label}.`;
    if (gate === "SUBMIT" || wait === "approve") return label ? `I do not see it done yet. Press Yes and I click ${label}. Or do it yourself in the tab, then say done.` : "I do not see it sent yet. Send it in the tab, then say done.";
    if (gate === "LOGIN" || wait === "login") return "I still see the login on the page. Please finish the login in the tab, then say done.";
    if (gate === "OTP" || gate === "CAPTCHA" || wait === "code") return "I still see the code step on the page. Please finish it in the tab, then say done.";
    if (gate === "PAYMENT") return "I do not see the payment finished yet. Please finish it in the tab, then say done.";
    if (wait === "answer") return "I still need your answer. Please give it, then say done.";
    return "I do not see that step done on the page yet. Please finish it in the tab, then say done.";
  },
  /** D-rev31: a done at an approve wait while this process does not hold the run: nothing can check the page, nothing closes. */
  engineAway: (label?: string): string => `I check the page when the run is back. Press Yes and I click ${label || "Send"}.`,
  /** D-rev19: a [Yes] / [No] of an older card (another question, another tab). */
  oldQuestion: "This question is old. Use the newest card.",
  /** D-rev19: the task changed while I read your message (checked again under the lock): nothing was done. */
  movedOn: "The task changed just now, so I did nothing. Look at the newest card and say it again.",
  /** Button labels of the controller's own replies. */
  buttons: { done: "done", stop: "stop" },
  /** No model (ORCHESH_BRAIN=0) and no command: the buttons are the way. */
  useButtons: "Use the buttons on the card, or type a command that starts with /, for example /done or /stop.",
  /** The allowed intents in plain words (for notNow). */
  intent: {
    answer: "answer the question", steer: "tell me how to do a step", confirm_done: "tell me you did it",
    retry_step: "ask me to do it again", approve: "say yes", decline: "say no", new_order: "give a new task",
    side_task: "give a task to do first", stop: "stop", pause: "pause", resume: "resume", rule: "teach me a rule",
    save: "save it", question: "ask me something",
  },
} as const;

/**
 * FIND (lane/find): the card that asks which saved skill an order means, and the Skills page's "Merge into..." action.
 * Names and plain words only (R2, R3).
 */
export const FIND_TERMS = {
  /** "Use **name**?" asked when the finder is not sure (or two skills fit about the same). */
  ask: (name: string, site?: string | null) => `Use **${name}**${site ? ` on ${site}` : ""}? I am not sure this order means it.`,
  yes: "Yes",
  other: "Other skill",
  otherPick: "Other skill...",
  learn: "Learn new",
  closed: "This question is over. Use the newest card.",
  gone: "That skill is not available any more.",
  merge: {
    heading: "Merge into another skill",
    note: "The skill you pick stays. This skill's ways of asking move to it, and this one is retired (never deleted).",
    action: "Merge into...",
    pick: "Pick the skill to keep",
    button: "Merge",
    done: (kept: string) => `Merged into ${kept}. This skill is retired.`,
    refused: "I could not merge these skills.",
    none: "You have no other saved skill to merge into.",
  },
} as const;

/**
 * EXT (lane X): "use a skill and extend it". The extend card (an order that asks for more than a saved skill does) and the
 * end card that shows what changed. Labels only, never a value (R2).
 */
export const EXTEND_TERMS = {
  /** "I know **name**. Your order asks for more: <extra>." `extra` = the words of `extraWords`. */
  intro: (name: string, extra: string) => `I know **${name}**. Your order asks for more: ${extra}.`,
  /** The plain words of one kind of "more". `repeat` says the count when the model read one. */
  extra: {
    repeat: (n?: number) => (n ? `do it ${n} times` : "do it more than once"),
    add_step: "an extra step after it",
    other: "something more",
  },
  none: "something more",
  use: "Use skill + learn the extra",
  scratch: "Learn from scratch",
  replay: "Just replay",
  closed: "This question is over. Use the newest card.",
  /** The skill changed (a newer saved version) after the card was shown. */
  changed: "This skill changed since I offered it. Send the order again.",
  /** A control that is not a templated value: the end card names its kind, never its own text (R2). */
  control: (role: string) => `a ${role.replace(/[^a-z ]/gi, "").toLowerCase().slice(0, 20) || "control"}`,
  /** Over the cap or no number: the same words as the loop's own ask (engine/repeat.ts), said before any model call. */
  askCount: (max: number) => `Tell me how many times, a whole number from 1 to ${max}. I do at most ${max} at once.`,
  /** The order asks for "more times" with no number the code can read: the order is not kept; the user says it again with the number. */
  askCountAgain: (max: number) => `Say it again with the number, for example "do it 5 times". I do at most ${max} at once.`,
  /** A known card's count, but the skill cannot be extended or looped: nothing starts, and the user hears why. */
  cantRepeat: (reason: string) => `This skill can't repeat yet: ${reason}`,
  /** The end card. */
  result: {
    head: (name: string) => `I did the order. Here is what changed in **${name}**:`,
    unchanged: (n: number) => `${n} saved ${n === 1 ? "step stays" : "steps stay"} as they are.`,
    more: (n: number) => `and ${n} more`,
    loop: "It repeats the send, so it is a new task.",
    update: (name: string) => `Update ${name}`,
    saveNew: "Save as new skill",
    nameLabel: "Name of the new skill",
    dont: "Don't save",
    ops: { add: "add", change: "change", remove: "remove" },
    was: "was",
    done: {
      update: (name: string) => `Saved: **${name}** is updated. The old one is kept.`,
      new: (name: string) => `Saved as a new skill: **${name}**. The old skill is unchanged.`,
      none: "OK, I saved nothing.",
    },
    refused: "I could not save it. Try again.",
    failed: "I could not show the result. What I learned is kept.",
  },
} as const;

/** D-srv: the browser pane on the run page (our server's Chrome shown live, or "running in your Chrome"). */
export const BROWSER_TERMS = {
  where: "Run in",
  myChrome: "My Chrome",
  finorchBrowser: "FINORCH browser",
  runningLocal: "Running in your Chrome",
  runHere: "Run it in the FINORCH browser",
  connecting: "Connecting to the browser…",
  live: "Live view",
  takeOver: "Take over",
  giveBack: "Give back",
  minLeft: "min left",
  youHaveIt: "You have the browser. The agent is paused.",
  agentHasIt: "The agent is working. Press Take over to type or click yourself.",
  ended: "The run is over, so the live view is closed.",
  lost: "The live view was lost. Trying again…",
  unavailable: "The browser is not available right now.",
  canvasLabel: "Live view of the FINORCH browser",
  stepShot: "Last step",
  /** D-cloudrun3: a per-run browser is coming up (up to 90 s). */
  starting: "Starting the FINORCH browser…",
  /** Why the live browser of this task stopped (runs.browser_end). */
  endNotStarted: "The FINORCH browser did not start, so this task stopped. Nothing was done on any site. You can run it in your own Chrome.",
  endIdle: "No one was watching while the task waited for you, so I paused it and closed the browser. Resume it to go on from the last saved step.",
  endWallClock: "The task used the browser for its longest time, so I paused it. Resume it to go on from the last saved step.",
  endLost: "The FINORCH browser stopped. The task is paused at its last saved step. Resume it to go on.",
  endDsc: "Signing with your DSC needs your own computer. Continue this task in your Chrome.",
  useMyChrome: "Use my Chrome",
  usingMyChrome: "Your next task runs in your Chrome.",
} as const;

/**
 * D-startcard1: the chat-start card "How should I do this?" (where a browser task runs: the user's own Chrome or the FINORCH live
 * browser) and the one line said instead of it. Button labels stay within 40 characters (the text card's button limit).
 */
export const START_CARD_TERMS = {
  question: "How should I do this?",
  /** The two choices; `cost` is the quote ("~100 credits"), absent when credits are off. */
  myChrome: (cost?: string) => (cost ? `Use my Chrome ${cost}` : "Use my Chrome"),
  live: (cost?: string) => (cost ? `Use the live browser ${cost}` : "Use the live browser"),
  /** A quote: one number when the estimate is sure, a range when it is not (never under the likely cost). */
  quote: (low: number, high: number) => (high <= 0 ? "no credits" : low >= high ? `~${low.toLocaleString("en-US")} credits` : `~${low.toLocaleString("en-US")}-${high.toLocaleString("en-US")} credits`),
  balance: (n: number) => `You have ${Math.max(0, Math.round(n)).toLocaleString("en-US")} credits.`,
  remember: "Remember my choice",
  /** Why one choice is picked first. */
  noExtension: "Your Chrome is not connected to FINORCH, so the live browser is picked.",
  lowBalance: (place: "local" | "server") => `You do not have enough credits for ${place === "server" ? "the live browser" : "your Chrome"}.`,
  notEnough: "not enough credits",
  /** The card after the press. */
  picked: (place: "local" | "server") => (place === "server" ? "Running in the live browser." : "Running in your Chrome."),
  remembered: "I will use this every time. Change it in Settings > Tasks.",
  closed: "This choice is closed. Give the order again.",
  /** The live region while the card waits. */
  status: "Choose where this task runs.",
  /** The one line said in place of the card. */
  lineDefault: (place: "local" | "server") => (place === "server"
    ? "This runs in the live browser. To change it, go to Settings > Tasks."
    : "This runs in your Chrome. To change it, go to Settings > Tasks."),
  lineNoLive: "The live browser is not set up here, so this runs in your Chrome.",
  lineDsc: "This task needs your DSC token, so it runs in your Chrome.",
  /**
   * D-startcard3: short typed answers while the card waits (checked whole, any letter case, after "use" / "the" / "in" and a
   * closing "please" or full stop are taken off). The card's own button labels count too. Anything else goes to the brain.
   */
  typed: {
    local: ["my chrome", "chrome", "my own chrome", "my browser"],
    server: ["live browser", "live", "cloud", "cloud browser", "finorch browser"],
    stop: ["stop", "cancel", "stop it", "cancel it", "never mind", "nevermind"],
  },
  /** The one line after a typed stop or cancel while the card waits (the start it held is dropped). */
  dropped: "Stopped. Nothing started.",
} as const;

/** LIST: "loop over a list". Words the owner sees when the sheet's columns are matched to a skill's values. */
export const LIST_TERMS = {
  /** The column-to-value map could not be made or did not pass the code's check. */
  noMatch: "I could not match the sheet's columns to the skill's values.",
  /** The model call failed. */
  aiFailed: "I could not read the sheet's columns now. Try again.",
  /** A header the model never saw (empty or looks like a value): shown as the position. */
  column: (n: number) => `Column ${n}`,
  // #6 loop over a list: the driver's and the card's words (counts, labels and statuses only, never a cell).
  noFile: "I cannot find that sheet. Attach the .xlsx or .csv file in this chat, then give the order again.",
  notSheet: "That file is not a sheet. Use an .xlsx or .csv file.",
  fileGone: "The sheet is no longer there. Attach it again.",
  fileChanged: "The sheet changed after the list was made. Give the order again.",
  noSkill: "I cannot use that skill: its saved steps do not check out.",
  skillChanged: "The skill changed after the list was made. Give the order again.",
  noValues: "That skill types no values, so there is nothing to take from the sheet.",
  badMap: "I could not match the sheet's columns to the skill's values.",
  overCap: (rows: number, cap: number) => `The sheet has ${rows} rows. I do at most ${cap} at once: split the sheet and give the order for each part.`,
  noList: "That list was not found.",
  started: "That list has started already.",
  busy: "A row is still going.",
  done: "All rows are done.",
  nothingLeft: "No rows are left to do.",
  notStarted: "The row could not start.",
  emptyCell: (col: number) => `Column ${col} is empty in this row.`,
  badCell: (col: number) => `Column ${col} does not look right in this row.`,
  rowGoal: (name: string, no: number, total: number) => `${name} (row ${no} of ${total})`,
  rowFailed: "The run failed.",
  rowStopped: "Stopped.",
  /** D-integ-review1 (L1): the row's government run ended without the owner's own Submit: the list pauses before the next row. */
  rowSubmitOwed: "Done, but the government Submit is yours. Submit it on the portal and press “I submitted it” in the chat, then Resume for the next row.",
  rowStarted: (no: number, total: number) => `Row ${no} of ${total} started.`,
  statusLine: (status: string) => ({ ready: "The list has not started.", running: "The list is running.", paused: "The list is paused.", stopped: "The list is stopped.", done: "The list is done." } as Record<string, string>)[status] ?? "The list is not running.",
  offer: (name: string, rows: number, file: string) => `I can run ${name} once for each of the ${rows} rows in ${file}. These columns fill these values:`,
  noUpload: "Attach the sheet (.xlsx or .csv) in this chat, then give the order again.",
  start: "Start",
  startStrict: "Start, stop if a row fails",
  cancel: "Cancel",
  pause: "Pause",
  resume: "Resume",
  stop: "Stop",
  download: "Download result (CSV)",
  progress: (ended: number, total: number) => `${ended} of ${total} rows finished`,
  rowStatus: { queued: "queued", running: "running", done: "done", failed: "failed", needs_you: "needs you" } as Record<string, string>,
  csv: { row: "Row", status: "Status", note: "Note" },
} as const;

/**
 * #5 WORKFLOWS (D-wf1): the list, the editor and the run page. "skill" is the word for a saved task (D-167). The
 * words "version", "signed" and "draft" are banned on screen, so a saved state reads "v3, checked" (R8: the run checks
 * the saved state before it starts).
 */
export const WORKFLOW_UI_TERMS = {
  nav: "workflows",
  pageTitle: "Workflows",
  listTitle: "workflows",
  listNote: "Chain your skills into one job. Each step hands its results to the next by name.",
  empty: "No workflow yet. Chain two skills to start.",
  newWorkflow: "New workflow",
  caption: "Your workflows",
  colName: "Name",
  colSchedule: "Runs",
  colLast: "Last run",
  colSteps: "Steps",
  onDemand: "When you press Run now",
  never: "No run yet",
  steps: (n: number) => `${n} ${n === 1 ? "step" : "steps"}`,
  saved: (n: number) => `v${n}, checked`,
  more: "Earlier saves",
  // editor
  newTitle: "New workflow",
  back: "All workflows",
  nameLabel: "Name",
  namePlaceholder: "Monthly GST",
  startLabel: "Start values",
  startNote: "Names the workflow asks for when it starts. Only names, never the value.",
  startAdd: "Add start value",
  startRemove: (n: string) => `Remove start value ${n}`,
  blocksLabel: "Steps",
  addBlock: "Add a step",
  addKind: "Kind of step",
  addButton: "Add",
  kinds: {
    skill: "Skill", loop: "Repeat for each item", extract: "Read a file", condition: "If", wait: "Wait", email: "Email", http: "Web call",
  },
  kindHelp: {
    skill: "Runs one of your saved skills.",
    loop: "Runs a skill once for each item of a list.",
    extract: "Reads a table out of a file.",
    condition: "Looks at how an earlier step ended and chooses where to go.",
    wait: "Pauses the workflow for some minutes.",
    email: "Sends an email from your connected mail.",
    http: "Calls a web address you set, for a webhook.",
  },
  blockN: (i: number, kind: string, label: string) => `Step ${i}, ${kind}${label ? `: ${label}` : ""}`,
  moveUp: (label: string) => `Move ${label} up`,
  moveDown: (label: string) => `Move ${label} down`,
  remove: (label: string) => `Remove ${label}`,
  edit: (label: string) => `Open ${label}`,
  close: (label: string) => `Close ${label}`,
  untitled: "new step",
  labelLabel: "Name of this step",
  onFailLabel: "If this step fails",
  onFail: { stop: "Stop the workflow", continue: "Carry on with the next step" },
  skillLabel: "Skill",
  skillPick: "Choose a skill",
  noSkills: "You have no saved skill yet. Teach FINORCH one in a chat first.",
  inputsLabel: "Gets",
  inputsNote: "The skill's own name on the left, a name from an earlier step on the right.",
  inputParam: "The skill's name for it",
  inputValue: "Value name",
  pickValue: "Choose a name",
  addInput: "Add a name",
  removeInput: (p: string) => `Remove ${p}`,
  noNames: "No name from an earlier step is available yet.",
  outputsLabel: "Leaves behind",
  outputsNote: "Names this step makes for later steps, one per line.",
  outputsPlaceholder: "file.gstr2b",
  overLabel: "List to go over",
  itemAsLabel: "Name for each item",
  fromLabel: "File to read",
  asLabel: "Save the table as",
  condBlockLabel: "Earlier step",
  condIsLabel: "ended as",
  condThenLabel: "If yes",
  condElseLabel: "If no",
  condNext: "Go on with the next step",
  condEnd: "End the workflow",
  condGoto: (label: string) => `Jump to ${label}`,
  noEarlier: "Put this after the step it looks at.",
  outcomes: { done: "done", failed: "failed", stopped: "stopped", skipped: "skipped", no_data: "found nothing" },
  minutesLabel: "Minutes to wait",
  toLabel: "Send to (names that hold the address)",
  subjectLabel: "Subject",
  bodyLabel: "Message",
  bodyNote: "Plain words. Add a value name where the value belongs: FINORCH fills it in. The AI never sees the value.",
  insertName: "Insert a name",
  insertPick: "Choose a name to insert",
  attachLabel: "Attach files (names)",
  urlLabel: "Web address (https)",
  urlNote: "The address must be one you allowed in settings. Private or internal addresses are always refused.",
  methodLabel: "Method",
  bodyKeyLabel: "Field",
  bodyKeyPlaceholder: "gstin",
  addField: "Add a field",
  removeField: (k: string) => `Remove field ${k}`,
  scheduleLabel: "When to run",
  scheduleCustom: "Custom (5 fields, India time)",
  scheduleCronLabel: "Schedule line",
  scheduleCronNote: "Minute, hour, day of month, month, day of week. India time.",
  presets: {
    none: "Only when I press Run now",
    daily: "Every day at 09:00",
    weekdays: "Every weekday at 09:00",
    weekly: "Every Monday at 09:00",
    monthly: "Every month on day 1 at 09:00",
  },
  save: "Save",
  saving: "Saving...",
  savedOk: "Saved.",
  runNow: "Run now",
  runSaveFirst: "Save first, then run it.",
  starting: "Starting...",
  archive: "Remove workflow",
  fixFirst: (n: number) => `Fix ${n} ${n === 1 ? "thing" : "things"} first.`,
  blockHasErrors: "Needs a fix",
  generalErrors: "The workflow",
  notFound: "That workflow is not there.",
  startNeeds: "Fill in the start values first.",
  // run page
  runBack: "Back to workflow",
  stop: "Stop",
  stopping: "Stopping...",
  runStatus: {
    running: "Working", waiting_owner: "Waits for you", done: "Done", failed: "Failed", stopped: "Stopped",
  },
  blockStatus: {
    pending: "Waiting its turn", running: "Working", waiting_owner: "Waits for you", done: "Done", failed: "Failed", skipped: "Skipped",
  },
  triggers: { manual: "Run by you", schedule: "Ran on schedule", chat: "Started from chat", api: "Started by your API key" },
  continuesOnFail: "Carries on if it fails",
  stopsOnFail: "Stops the workflow if it fails",
  openSkillRun: "Open the skill run",
  until: (t: string) => `Until ${t}`,
  announce: (s: string) => `Workflow: ${s}`,
  runsHead: "Recent runs",
  noRuns: "No run yet.",
  // cron in words
  cron: {
    everyDay: (t: string) => `Every day at ${t} IST`,
    everyWeekday: (t: string) => `Every weekday at ${t} IST`,
    everyWeek: (d: string, t: string) => `Every ${d} at ${t} IST`,
    everyMonth: (day: number, t: string) => `Every month on day ${day} at ${t} IST`,
    everyHour: (m: number) => (m === 0 ? "Every hour, on the hour" : `Every hour at minute ${m}`),
    everyN: (n: number) => `Every ${n} minutes`,
    custom: (c: string) => `Custom schedule (${c}), India time`,
    days: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  },
} as const;

/** #14 M4: Settings > Sites, "web addresses workflows may call" (the HTTP block's allowed list). */
export const HTTP_ALLOWLIST_TERMS = {
  heading: "Web addresses workflows may call",
  help: "A workflow can send a message to a website only if its name is on this list. Private and internal addresses are always refused.",
  label: "Website name",
  placeholder: "hooks.example.com",
  add: "add",
  remove: "remove",
  empty: "No website is allowed yet.",
  added: (host: string) => `${host} is allowed.`,
  removed: (host: string) => `${host} is no longer allowed.`,
  bad: "That is not a website name. Use the name only, like hooks.example.com.",
  failed: "Something went wrong. Try again.",
} as const;

/** #15: Settings › API (keys for other apps, webhooks). Plain words; a key and a webhook secret are shown once. */
export const API_TERMS = {
  intro: "Let another app start your skills and read their runs. Pay, a government submit, OTP, captcha and signing stay yours: such a run waits for you here.",
  keysHeading: "API keys",
  newKey: "new key",
  keyName: "name",
  scopes: "what it may do",
  scopeWords: {
    "runs:read": "read runs", "runs:write": "start and cancel runs", "skills:read": "list skills", "workflows:run": "run workflows", "files:read": "read run files",
  } as Record<string, string>,
  create: "create key",
  creating: "creating…",
  cancel: "cancel",
  shownOnce: "Copy this key now. It is shown only once.",
  copy: "copy",
  copied: "copied",
  done: "done",
  noKeys: "No API keys yet.",
  cols: { name: "name", key: "key", scopes: "may", lastUsed: "last used", action: "action" },
  never: "never",
  revoked: "revoked",
  revoke: "revoke",
  revokeAsk: (name: string) => `Revoke ${name}? Apps using it stop at once.`,
  revokeYes: "yes, revoke",
  webhooksHeading: "webhooks",
  webhookHelp: "We send a POST to this https address when a run starts, needs you, or ends. Check it with the secret shown once.",
  webhookUrl: "https address",
  addWebhook: "add webhook",
  noWebhooks: "No webhooks yet.",
  secretOnce: "Copy this signing secret now. It is shown only once.",
  remove: "remove",
  docs: "API reference (OpenAPI)",
  failed: "Something went wrong. Try again.",
} as const;

/**
 * D-choices (incident 01a25e4a): the words of a page choice (a menu, a select, a radio group). A choice card's buttons are
 * the page's own option labels; code clicks the one the owner picks (the AI never sees the answer, R2). Simple English.
 */
export const CHOICE_TERMS = {
  /** missing_data footer of a choice: what happens with the pick. */
  footerChoice: "Pick one. FINORCH clicks it on the page for you.",
  /** missing_data footer of a secret or personal value (unchanged words). */
  footerPrivate: "Only you see it. The AI never does.",
  /** The honest stop: a click opened the options but none could be picked. */
  menuNotPicked: "I opened the menu but could not pick an option.",
  /** The line under that stop: the buttons, or the owner's own hand. */
  pickOrDo: "Press the option you want and I click it. Or pick it yourself in the site tab, then press done.",
  /** The hint an option button gives the run (the label is the page's own option text). */
  chooseHint: (label: string) => `Choose the option "${label}" in the menu (open it, then click that option).`,
  /** A typed reply to a choice card that is none of its options. */
  notAnOption: (options: readonly string[]) => `That is not one of the options. Press one of: ${options.join(", ")}.`.slice(0, 300),
  /** A steer that could not be used: one plain line, why and what to do (never silent). */
  steerRefused: {
    secret: "I did not use that: it looks like a password or code. Say it again without it; I type secrets from your saved values.",
    secretPage: "I did not use that: this page has a password box, so a few words may be the password. Say what to do in a full sentence.",
    empty: "I did not get any words I could use. Say what I should do next.",
    notLive: "That task is not running now, so I could not use your words. Give the order again to start it.",
    value: "I did not use that: it holds a saved value I could not name safely. Say it again without the value.",
  },
} as const;

/**
 * Calm chat (owner, 15 Dec 2026: "communicate in a small way, simple and smooth, polished, calm"): the words of the
 * problem card (title, "What I tried", next-step buttons), the answer chips and the compact step list. Short lines.
 * The logic that picks them is in calm.ts (pure, shared by the app's chat and the extension side panel).
 */
export const CALM_TERMS = {
  tried: "What I tried",
  details: "Details",
  hideDetails: "Hide details",
  orType: "Or type your answer.",
  stopAsk: "Stop this task?",
  /** Problem titles: one line, what went wrong. `what` is a step's own words, `site` a site's name. */
  title: {
    stuck: (what: string) => (what ? `Stuck on “${what}”` : "I am stuck on this step"),
    no_change: "The page did not change",
    blocked: (site: string) => `I could not open ${site}`,
    bot_check: (site: string) => `${site} wants a human check`,
    key: "Your API key did not work",
    credit: "The AI account has no credit left",
    limit: "Monthly token limit reached",
    timeout: "The page did not answer",
    no_extension: "The extension did not answer",
    page_changed: "The page changed",
    site_down: (site: string) => `${site} looks down`,
    rule: "A site rule stopped me",
    integrity: "The saved steps failed a check",
    connection: "The connection ran out",
    unknown: "I could not go on",
    paused: "Paused",
  },
  /** One short line: what the user does now. */
  hint: {
    self: (site: string) => `Do it in the ${site} tab, then press done.`,
    reload: (site: string) => `Check the ${site} tab (reload it if it is empty), then press done.`,
    bot_check: (site: string) => `Do the check in the ${site} tab, then press done.`,
    fix: "Fix it, then press done.",
    key: "Fix the key in Settings, then press done.",
    credit: "Add credit to the Anthropic account that holds this app's key, then press done.",
    limit: "Raise the limit in Settings, then press done.",
    rule: "Change the site rule, then press done.",
    no_extension: "Check that the extension is on, then press done.",
  },
  /** "What I tried" bullets (no value ever: step names and counts only). */
  triedLine: {
    times: (what: string, n: number) => `“${what}”, ${n} times`,
    inARow: (n: number) => `${n} actions in a row`,
    last: (what: string) => `Last: “${what}”`,
    refused: (n: number) => `${n} actions, all refused`,
    watched: (min: number) => `Watched the page for ${min} min`,
    waited: (min: number) => `Waited ${min} min`,
    actions: (n: number) => `${n} actions`,
    step: (what: string) => `“${what}”`,
    stepNo: (n: number, what: string) => (what ? `Step ${n}: ${what}` : `Step ${n}`),
    tries: (n: number) => `${n} ${n === 1 ? "try" : "tries"}`,
    pointer: "A pointer click",
    element: "A click on the element",
    enter: "The Enter key",
  },
  button: {
    retry: "try again",
    self: "I'll do it",
    stop: "stop",
    stopYes: "yes, stop",
    keepGoing: "keep going",
    details: "details",
    hideDetails: "hide details",
    fixKey: "fix key",
    settings: "open settings",
    rules: "site rules",
    resume: "resume",
    editSteps: "edit steps",
  },
  /** Compact step list: "+3 done" for the done steps above the last few. */
  moreDone: (n: number) => `+${n} done`,
} as const;

/**
 * Panel feature 2 (owner spec, 15 Dec 2026): 👍 / 👎 on an agent message. 👍 = seen (no reply). 👎 = one short question that
 * names the message; the user's next answer is kept as a note for the team. A reaction is never an approval.
 */
export const REACTION_TERMS = {
  group: "Rate this answer",
  up: "Good answer",
  down: "Not good",
  /** The one question after a 👎 (the quote is the message's own first words, cut short by code). */
  ask: (quote: string) => `What should I change about "${quote}"?`,
  /** The same question for a message with no words of its own (a card with buttons only). */
  askThis: "What should I change about this answer?",
  saved: "Thanks. I saved your note for the team.",
  notKept: "I did not keep that note: it looked like personal data. Write it again without it.",
  failed: "That did not save. Try again.",
  notKeptMark: "(Note not kept: it looked like personal data.)",
} as const;

/**
 * D-fetchflow1 (owner, 17 Dec 2026): the data-fetch flow in the chat's right panel. While a real fetch runs, each source
 * (Outlook, SharePoint, OneDrive, Gmail, Google Drive, your uploads, another app) is one line to FINORCH and then to you;
 * when all are done the flow folds into one line ("Read 3 mails, 2 files"). Plain short words (ASD-STE100).
 */
export const FETCH_FLOW_TERMS = {
  title: "Getting your data",
  aria: "Data FINORCH reads now",
  sources: "From",
  finorch: "FINORCH",
  you: "You",
  reads: "reads the data",
  sourceName: {
    outlook: "Outlook", sharepoint: "SharePoint", onedrive: "OneDrive", gmail: "Gmail", gdrive: "Google Drive", upload: "Your files", other: "Other app",
  },
  unit: (n: number, unit: "mail" | "file" | "event" | "contact" | "item") => `${n} ${unit === "item" ? "value" : unit}${n === 1 ? "" : "s"}`,
  connecting: "connecting",
  waiting: "waiting",
  reading: "reading",
  done: "done",
  failed: "did not work",
  ready: "Ready for you",
  working: "Working",
  retry: "Try again",
  retrying: "Trying again…",
  retryGone: "This cannot run again now. Ask FINORCH again in the chat.",
  why: {
    connect: "Connect this app again, then try again.",
    failed: "FINORCH could not read this. Try again.",
    file: "FINORCH could not keep this file.",
  },
  /** The folded line once every source is done: "Read 3 mails, 2 files." */
  folded: (parts: readonly string[]) => (parts.length ? `Read ${parts.join(", ")}.` : "Read nothing new."),
  failedCount: (n: number) => `${n} ${n === 1 ? "source" : "sources"} did not work.`,
  showRead: (name: string) => `Show what FINORCH read from ${name}`,
  readList: (name: string) => `Read from ${name}`,
  noNames: "No names to show.",
  more: (n: number) => `+${n} more`,
  legendMoving: "data moving",
  legendWaiting: "waiting",
  legendFailed: "did not work",
} as const;
