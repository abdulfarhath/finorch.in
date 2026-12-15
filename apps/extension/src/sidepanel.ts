// Side panel (F7, D-click2): small. Header (logo, connection dot + word), the current step line, ONE button for the
// user's step in the app's own words (handoff-words.ts, a copy of the app's table), stop, and a link to the app.
// The step list, dispatch diagram, evidence, this browser and allowed sites live in the app (Settings). Two parts
// stay because they work only here: the "allow" click for a site that still needs the browser's ok (site access
// "ask": chrome.permissions.request needs a click in an extension page), and the Prepare + check copy sheet (B5.7).
// Reads state from chrome.storage.session (never the token, never a value); every action goes to the worker.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, EXT_BUILD, SITE_ACCESS_ALL } from "./config.ts";
import { type FieldState, boxKey, slashFocuses, zFieldState } from "@orchesh/shared";
import { type Session, getSession } from "./device.ts";
import { type GateView, getGate } from "./gate-ui.ts";
import { approveWords, handoffWords, workingLine } from "./handoff-words.ts";
import { draftGateWords } from "./draft-card.ts";
import {
  PREPARE_CHECK,
  type PanelMessage,
  type PanelReply,
  type Sheet,
  type SheetState,
  zPanelReply,
} from "./messages.ts";
import { SHEET_STATE_KEY, copyValue, fetchSheet, getSheetState } from "./prepare.ts";
import { type RunView, getRunView } from "./run-ui.ts";
import { buildLine, parseBuild } from "./build-line.ts";
import { STEP_MARK, panelProblem, panelSteps } from "./panel-view.ts";
import { CALM_TERMS, TAKE_CONTROL_TERMS } from "@orchesh/shared";
import { barView, getBar } from "./progress.ts";
import { renderBar, turnView } from "./bar-ui.ts";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing in sidepanel.html`);
  return el as T;
}

const conn = byId<HTMLSpanElement>("conn");
const stepLine = byId<HTMLHeadingElement>("step");
const live = byId<HTMLParagraphElement>("live");
const sites = byId<HTMLElement>("sites");
const list = byId<HTMLUListElement>("hosts");
const status = byId<HTMLParagraphElement>("status");
const primary = byId<HTMLButtonElement>("btn-primary");
const stopButton = byId<HTMLButtonElement>("btn-stop");
const openApp = byId<HTMLAnchorElement>("open-app");
const sheetSection = byId<HTMLElement>("sheet");
const sheetProgress = byId<HTMLParagraphElement>("sheet-progress");
const sheetLive = byId<HTMLParagraphElement>("sheet-live");
const sheetFields = byId<HTMLDivElement>("sheet-fields");
const buildEl = byId<HTMLParagraphElement>("build");
const problemEl = byId<HTMLElement>("problem");
const problemHint = byId<HTMLParagraphElement>("problem-hint");
const problemTried = byId<HTMLDivElement>("problem-tried");
const problemTriedList = byId<HTMLUListElement>("problem-tried-list");
const selfButton = byId<HTMLButtonElement>("btn-self");
const stepsEl = byId<HTMLUListElement>("now-steps");
// Panel 5 / 6: the checklist, the "Your turn" card and the Take control button (always there during a run).
const barEls = {
  bar: byId<HTMLElement>("bar"), count: byId<HTMLSpanElement>("bar-count"), updated: byId<HTMLSpanElement>("bar-updated"),
  meter: byId<HTMLDivElement>("bar-meter"), fill: byId<HTMLSpanElement>("bar-fill"), waiting: byId<HTMLParagraphElement>("bar-waiting"),
  list: byId<HTMLUListElement>("bar-list"),
};
const turnEl = byId<HTMLElement>("turn");
const turnTitle = byId<HTMLHeadingElement>("turn-h");
const takeButton = byId<HTMLButtonElement>("btn-take");
const controlButton = byId<HTMLButtonElement>("btn-control");
openApp.href = APP_ORIGIN;

type Tone = "ok" | "needs" | "error" | "dim";
const ICON: Record<Tone, string> = { ok: "✓", needs: "!", error: "✕", dim: "–" };

/** A Hallmark readout with an icon, so the state is not told by colour alone. */
function badge(tone: Tone, word: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = `readout badge ${tone}`;
  const icon = document.createElement("span");
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = ICON[tone];
  span.append(icon, ` ${word}`);
  return span;
}

function say(tone: Tone, text: string, el: HTMLElement = status): void {
  el.replaceChildren(badge(tone, text));
}

/** The header's connection readout: a coloured dot (decoration) and the word, which carries the state. */
function connWord(tone: Tone, word: string): void {
  const dot = document.createElement("span");
  dot.className = `dot ${tone}`;
  dot.setAttribute("aria-hidden", "true");
  conn.className = `readout conn ${tone}`;
  conn.replaceChildren(dot, word);
}

async function ask(msg: PanelMessage): Promise<PanelReply> {
  const reply = zPanelReply.safeParse(await chrome.runtime.sendMessage(msg).catch(() => null));
  return reply.success ? reply.data : { ok: false, error: "network" };
}

// ── a site that needs the browser's ok (site access "ask") ─────────────────────────────────────────────────

function allowRow(host: string): HTMLLIElement {
  const origins = [originPattern(host)];
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.className = "host";
  name.textContent = host;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn--primary btn--sm";
  button.textContent = "allow";
  button.setAttribute("aria-label", `Allow FINORCH on ${host}`);
  // permissions.request needs the click's user gesture: call it before any await.
  button.addEventListener("click", () => {
    void chrome.permissions.request({ origins }).then((ok) => {
      say(ok ? "ok" : "dim", ok ? `Allowed on ${host}.` : `Not allowed on ${host}.`);
      void renderSites().then(() => stepLine.focus());
    });
  });
  li.append(name, badge("needs", "needs your ok"), button);
  return li;
}

/** Shows only the allowed sites the browser has not granted yet. Nothing in site access "all" (granted at install). */
async function renderSites(): Promise<void> {
  const hosts = SITE_ACCESS_ALL || !(await getSession()).device ? [] : ((await fetchAllowlist()) ?? []);
  const needs: string[] = [];
  for (const h of hosts) if (!(await chrome.permissions.contains({ origins: [originPattern(h)] }))) needs.push(h);
  list.replaceChildren(...needs.map(allowRow));
  sites.hidden = needs.length === 0 && status.childElementCount === 0;
}

// ── run: the step line and the one button ──────────────────────────────────────────────────────────────────

type Screen = "none" | "running" | "paused" | "turn" | "stuck" | "taken";

function screenOf(s: Session, g: GateView | undefined, v: RunView | undefined): Screen {
  if (!s.device || !s.runId) return "none";
  if (v?.runId === s.runId && v.phase === "taken_over") return "taken"; // panel 6: the user has the tab, even at a gate
  if (g) return "turn";
  if (v?.runId !== s.runId) return "running";
  if (v.phase === "stuck") return "stuck";
  if (v.phase === "taken_over") return "taken";
  if (v.phase === "paused") return "paused";
  return "running";
}

// A hand-over at a guarded control (A-67): the page shows no gate, but the next act is the human's.
const GUARD_LINE: Record<NonNullable<GateView["guard"]>, string> = {
  declaration: "Tick the declaration on the page yourself, then press the page's save or continue button. FINORCH never ticks a declaration.",
  nav: "Open the next page yourself (its link or tab). FINORCH never opens it for you.",
};

/** The run tab's host, for the site's name in the words ("Sign in to WhatsApp"). Undefined: "the site". */
async function runHost(v: RunView | undefined): Promise<string | undefined> {
  if (v?.tabId === undefined) return undefined;
  const tab = await chrome.tabs.get(v.tabId).catch(() => undefined);
  return tab?.url && URL.canParse(tab.url) ? new URL(tab.url).hostname : undefined;
}

/** The step line and the one button of a screen. `button` undefined: no button (the AI is working). */
function wordsOf(screen: Screen, s: Session, g: GateView | undefined, v: RunView | undefined, host: string | undefined): { line: string; button?: string } {
  if (screen === "none") return { line: s.device ? "No run. Give an order in the FINORCH app." : "Open the FINORCH app in this browser to connect." };
  if (screen === "turn" && g) {
    // D-core2-2d (D-cc2): an approve gate: the same question and [Yes] as the chat card; FINORCH clicks on Yes.
    if (g.draft && !g.guard) return draftGateWords(host); // panel spec 4: no button; the chat's draft card sends
    if (g.approveId && !g.guard) return approveWords(host);
    const w = handoffWords(g.kind, host);
    return { line: g.guard ? GUARD_LINE[g.guard] : w.line, button: g.guard ? "done" : w.button };
  }
  if (screen === "stuck") {
    const done = handoffWords("BLOCKED", host).button;
    if (v?.stuck?.load) return { line: "The page did not load. Reload the tab or wait, then press the button.", button: done };
    return { line: `I could not do ${v?.stuck?.intent ?? "this step"}. Do it in the tab, then press the button.`, button: done };
  }
  if (screen === "taken") return { line: TAKE_CONTROL_TERMS.youHaveControl, button: TAKE_CONTROL_TERMS.handBack };
  if (screen === "paused") return { line: "Paused.", button: "resume" };
  const now = v?.progress?.steps.find((st) => st.state === "working" || st.state === "next_gate");
  return { line: now ? workingLine(now.intent) : "working…" };
}

let shownScreen: Screen | undefined;

function renderRun(s: Session, g: GateView | undefined, v: RunView | undefined, host: string | undefined, bar: ReturnType<typeof barView>): void {
  const screen = screenOf(s, g, v);
  const view = v?.runId === s.runId ? v : undefined;
  if (!s.device) connWord("dim", "not connected");
  else if (!s.runId || s.conn === "open") connWord("ok", "connected");
  else if (s.conn === "retrying") connWord("needs", "reconnecting");
  else connWord("dim", "connecting");

  const w = wordsOf(screen, s, g, view, host);
  // Calm chat: a stuck step shows the chat's problem card (title on the step line, hint, What I tried, I'll do it).
  const p = screen === "stuck" ? panelProblem(view, host) : null;
  stepLine.textContent = p ? p.title : w.line;
  renderProblem(p);
  // Panel 5: the checklist when the run has a plan; else the compact step list.
  const showBar = screen === "none" ? null : bar;
  renderBar(barEls, showBar);
  renderSteps(screen === "none" || screen === "stuck" || showBar ? null : panelSteps(view));
  // Panel 6: "Your turn: <step>" at a user's step; Take control is there during the whole run.
  const turn = screen === "turn" ? turnView(g) : null;
  turnEl.hidden = !turn;
  turnTitle.textContent = turn?.title ?? "";
  controlButton.hidden = screen === "none" || screen === "taken" || !!turn;
  primary.hidden = w.button === undefined;
  primary.textContent = w.button ?? "";
  stopButton.hidden = screen === "none";

  if (screen === shownScreen) return;
  const before = shownScreen;
  shownScreen = screen;
  if (before === undefined) return;
  // A new state: focus moves to its line and it is said once (screen readers); a human step gets the button.
  if (w.button !== undefined) {
    primary.focus();
    say("needs", w.line, live);
  } else stepLine.focus();
}

/** The problem card's hint and "What I tried" (the title is the step line). */
function renderProblem(p: ReturnType<typeof panelProblem>): void {
  problemEl.hidden = !p;
  if (!p) return;
  problemHint.textContent = p.hint ?? "";
  problemHint.hidden = !p.hint;
  problemTried.hidden = p.tried.length === 0;
  problemTriedList.replaceChildren(...p.tried.map((t) => {
    const li = document.createElement("li");
    li.textContent = t;
    return li;
  }));
  selfButton.hidden = !p.next.includes("self");
}

/** The compact step list: "+N done", then each step with its mark (the word for screen readers). */
function renderSteps(v: ReturnType<typeof panelSteps>): void {
  stepsEl.hidden = !v;
  if (!v) return stepsEl.replaceChildren();
  const rows: HTMLLIElement[] = [];
  if (v.hiddenDone > 0) {
    const li = document.createElement("li");
    li.className = "xp-step is-more";
    li.textContent = CALM_TERMS.moreDone(v.hiddenDone);
    rows.push(li);
  }
  for (const it of v.items) {
    const li = document.createElement("li");
    li.className = `xp-step is-${it.state}`;
    const mark = document.createElement("span");
    mark.className = "xp-step__mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = STEP_MARK[it.state].mark;
    const text = document.createElement("span");
    text.className = "xp-step__text";
    text.textContent = it.text;
    text.title = it.text;
    const sr = document.createElement("span");
    sr.className = "sr-only";
    sr.textContent = `, ${STEP_MARK[it.state].word}`;
    li.append(mark, text, sr);
    rows.push(li);
  }
  stepsEl.replaceChildren(...rows);
}

function setBusy(busy: boolean): void {
  for (const b of [primary, stopButton, takeButton, controlButton]) b.disabled = busy;
}

/** Sends a run control to the worker; the worker updates storage.session and the panel re-renders from it. */
function control(msg: PanelMessage, pending: string, done: string): void {
  setBusy(true);
  say("dim", pending, live);
  void ask(msg).then((reply) => {
    setBusy(false);
    if (reply.ok) return say("ok", done, live);
    if (reply.error === "not_seen") return say("needs", "FINORCH has not seen your step yet. Do the step on the page, then press the button.", live);
    say("error", "Could not reach FINORCH. Try again.", live);
  });
}

primary.addEventListener("click", () => {
  void Promise.all([getSession(), getGate(), getRunView()]).then(([s, g, v]) => {
    const screen = screenOf(s, g, v);
    if (screen === "turn" && g?.draft && !g.guard) return; // panel spec 4: never sends a draft (no button is shown)
    if (screen === "turn" && g?.approveId && !g.guard) control({ t: "approve" }, "Clicking…", "FINORCH clicks it now.");
    else if (screen === "turn") control({ t: "continue" }, "Continuing…", "Sent. FINORCH goes on from the next page.");
    else if (screen === "stuck") control({ t: "stuck_done" }, "Saving your step…", "Your step is saved. The AI goes on from this page.");
    else if (screen === "taken") control({ t: "resume" }, "Handing back…", TAKE_CONTROL_TERMS.handedBack);
    else control({ t: "resume" }, "Resuming…", "The AI goes on from the page as it is now.");
  });
});
// Calm chat: [I'll do it] brings the run's tab to the front; the user does the step there, then presses done.
selfButton.addEventListener("click", () => {
  void getRunView().then(async (v) => {
    if (v?.tabId === undefined) return;
    const tab = await chrome.tabs.update(v.tabId, { active: true }).catch(() => undefined);
    if (tab?.windowId !== undefined) void chrome.windows.update(tab.windowId, { focused: true });
    say("needs", problemHint.textContent ?? "", live);
  });
});
/** Panel 6: the user takes the run's tab: the worker refuses every act there until Hand back; the tab comes to the front. */
function takeControl(): void {
  control({ t: "take_over" }, "Taking control…", TAKE_CONTROL_TERMS.youHaveControl);
  void getRunView().then(async (v) => {
    if (v?.tabId === undefined) return;
    const tab = await chrome.tabs.update(v.tabId, { active: true }).catch(() => undefined);
    if (tab?.windowId !== undefined) void chrome.windows.update(tab.windowId, { focused: true });
  });
}
takeButton.addEventListener("click", takeControl);
controlButton.addEventListener("click", takeControl);
stopButton.addEventListener("click", () => {
  if (!confirm("Stop this run? FINORCH will not do any more steps in it.")) return stopButton.focus();
  control({ t: "stop" }, "Stopping…", "Run stopped.");
});

// ── Prepare + check (B5.7) ─────────────────────────────────────────────────────────────────────────────────
// The sheet holds labels and bind names only; values are fetched one per Copy click.
type SheetField = Sheet["fields"][number];
const F = zFieldState.enum;
const TICK: Record<FieldState, { tone: Tone; word: string }> = {
  [F.filled]: { tone: "ok", word: "filled" },
  [F.empty]: { tone: "needs", word: "empty" },
  [F.error]: { tone: "error", word: "error" },
  [F.disabled]: { tone: "dim", word: "disabled" },
};

/** Sheet of the active run; `fields: null` = the run is not in Prepare + check mode. */
let sheet: { runId: string; fields: SheetField[] | null } | undefined;
let sheetLoading: string | undefined;
const ticks = new Map<string, HTMLElement>();

function fieldRow(runId: string, f: SheetField): HTMLLIElement {
  const li = document.createElement("li");
  const text = document.createElement("div");
  text.className = "field-row";
  const label = document.createElement("span");
  label.textContent = f.label;
  const bind = document.createElement("code");
  bind.textContent = f.bind;
  text.append(label, bind);
  const tick = document.createElement("span");
  ticks.set(f.bind, tick);
  li.append(text, tick);
  if (!f.valid) {
    // Copying a value that failed its validator only moves the error to the site.
    const hint = document.createElement("span");
    hint.className = "note";
    hint.textContent = "Fix it in the app, then reopen this panel.";
    text.append(hint);
    li.append(badge("needs", "not valid"));
    return li;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "btn btn--secondary btn--sm";
  button.textContent = "copy";
  button.setAttribute("aria-label", `Copy ${f.label}`);
  // The clipboard write needs the click's focus and activation: start the copy in the handler itself.
  button.addEventListener("click", () => {
    button.disabled = true;
    void copyValue(runId, f.bind).then((ok) => {
      button.disabled = false;
      button.focus();
      // Never announce or show the value: the label only.
      if (ok) say("ok", `Copied ${f.label}. Paste it into the field on the page.`, sheetLive);
      else say("error", `Could not copy ${f.label}. Press copy again.`, sheetLive);
    });
  });
  li.append(button);
  return li;
}

function buildSheet(): void {
  ticks.clear();
  const fields = sheet?.fields;
  if (!fields) {
    if (sheetSection.contains(document.activeElement)) stepLine.focus();
    sheetSection.hidden = true;
    sheetFields.replaceChildren();
    return;
  }
  const out: HTMLElement[] = [];
  let ul: HTMLUListElement | undefined;
  let section: string | undefined;
  for (const f of fields) {
    if (!ul || f.section !== section) {
      section = f.section;
      if (section) {
        const h = document.createElement("h3");
        h.textContent = section;
        out.push(h);
      }
      ul = document.createElement("ul");
      ul.className = "rows";
      out.push(ul);
    }
    ul.append(fieldRow(sheet!.runId, f));
  }
  sheetFields.replaceChildren(...out);
  if (fields.length === 0) say("dim", "This run has no fields to fill.", sheetLive);
  sheetSection.hidden = false;
}

/** Ticks only: rows are not rebuilt, so focus stays on the copy button the user pressed. */
function renderTicks(state: SheetState): void {
  if (!sheet?.fields) return;
  let filled = 0;
  let here = 0;
  for (const [bind, el] of ticks) {
    const st = state[bind];
    if (st) here += 1;
    if (st === F.filled) filled += 1;
    const t = st ? TICK[st] : { tone: "dim" as const, word: "not on this page" };
    el.replaceChildren(badge(t.tone, t.word));
  }
  const rest = ticks.size - here;
  const other = rest === 0 ? "" : `, ${rest} other ${rest === 1 ? "field" : "fields"} not on this page`;
  sheetProgress.textContent = here === 0
    ? `none of the ${ticks.size} fields is on this page`
    : `on this page: ${filled} of ${here} filled${other}`;
}

/** Fetch the sheet once per run. A failed fetch is retried on the next storage change or panel open. */
async function loadSheet(s: Session, v: RunView | undefined): Promise<void> {
  const runId = s.device ? s.runId : undefined;
  if (!runId) {
    if (sheet) {
      sheet = undefined;
      buildSheet();
    }
    return;
  }
  // A v3 run names its mode: only `prepare` has a sheet. A v2.1 run (no mode) asks the sheet route.
  const mode = v?.runId === runId ? v.mode : undefined;
  if (mode !== undefined && mode !== "prepare") {
    if (sheet?.runId !== runId || sheet.fields !== null) {
      sheet = { runId, fields: null };
      buildSheet();
    }
    return;
  }
  if (sheet?.runId === runId || sheetLoading === runId) return;
  sheetLoading = runId;
  const got = await fetchSheet(runId);
  sheetLoading = undefined;
  if ((await getSession()).runId !== runId || !got) return;
  sheet = { runId, fields: got.mode === PREPARE_CHECK || mode === "prepare" ? got.fields : null };
  buildSheet();
  renderTicks(await getSheetState());
}

// ── open app ───────────────────────────────────────────────────────────────────────────────────────────────
// No manual pairing: the open app tab connects this browser by itself (D-96, ExtensionLink). The link brings an open
// app tab to the front, or opens a new one.
openApp.addEventListener("click", (e) => {
  e.preventDefault();
  void chrome.tabs.query({ url: `${APP_ORIGIN}/*` }).then((tabs) => {
    const t = tabs[0];
    if (t?.id !== undefined) {
      void chrome.tabs.update(t.id, { active: true });
      if (t.windowId !== undefined) void chrome.windows.update(t.windowId, { focused: true });
    } else void chrome.tabs.create({ url: APP_ORIGIN });
  });
});

// ── build ids (CORE2-6, D-live1) ─────────────────────────────────────────────────────────────────────────────
// Footer: this extension's version and the app's build id, read when the panel opens and when it is shown again.
async function renderBuild(): Promise<void> {
  const res = await fetch(`${APP_ORIGIN}/api/build`, { cache: "no-store", signal: AbortSignal.timeout(5000) }).catch(() => null);
  const raw: unknown = res?.ok ? await res.json().catch(() => null) : null;
  const line = buildLine(chrome.runtime.getManifest().version, parseBuild(raw), EXT_BUILD);
  buildEl.textContent = line.text;
  buildEl.title = line.title;
  buildEl.classList.toggle("is-warn", line.warn);
}
void renderBuild();
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void renderBuild(); });

// User activity keeps the device signed in (T6). Throttled: one message a minute at most.
let lastPing = 0;
function activity(): void {
  if (Date.now() - lastPing < 60_000) return;
  lastPing = Date.now();
  void ask({ t: "activity" });
}
document.addEventListener("pointerdown", activity);
document.addEventListener("keydown", activity);

// Composer keys (SPEC-2 §3.4 c, D-129): the panel has no order box (orders are given in the app), so "/" focuses
// the first visible text box and Esc leaves a text box.
document.addEventListener("keydown", (e) => {
  const at = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
  if (slashFocuses(e, at)) {
    const box = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="text"]')).find((i) => i.offsetParent !== null);
    if (!box) return;
    e.preventDefault();
    box.focus();
  } else if (at instanceof HTMLInputElement && at.type === "text" && boxKey(e) === "blur") at.blur();
});

async function renderAll(changes?: Record<string, chrome.storage.StorageChange>): Promise<void> {
  const [s, g, v, b] = await Promise.all([getSession(), getGate(), getRunView(), getBar()]);
  const view = v?.runId === s.runId ? v : undefined;
  const bar = barView(b, view, { hold: !!g, time: (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) });
  renderRun(s, g, v, await runHost(view), bar);
  void loadSheet(s, v);
  if (changes?.[SHEET_STATE_KEY]) void getSheetState().then(renderTicks);
  if (!changes || changes.device) void renderSites();
}

chrome.storage.session.onChanged.addListener((changes) => void renderAll(changes));
chrome.permissions.onRemoved.addListener(() => void renderSites());
// A grant given outside this panel (Chrome's own Site access setting) shows here too.
chrome.permissions.onAdded.addListener(() => void renderSites());

void renderAll();
activity(); // opening the panel counts as activity and wakes the worker to reconnect a run
