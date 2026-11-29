// Side panel in the Hallmark look (F-07; fix-kit/design/screens/Ext*.html). Run area: soldier avatar, mode and
// progress (ExtTraining / ExtReplay), "your turn" (ExtYourTurn), "i am stuck" (ExtStuck), "you have control" (take
// over); controls pause / take over / stop in the footer. Also: pairing (B5.2), allowed sites, evidence screenshot
// state (B5.6), the Prepare + check field sheet (B5.7) and the demo / Teach recording (B5.8).
// Reads state from chrome.storage.session (never the token, never a value); every action goes to the worker.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, PAIR_PAGE, RULES_PAGE, SITE_ACCESS_ALL } from "./config.ts";
import { type AvatarState, type FieldState, type HandoverKind, TERMS, boxKey, slashFocuses, zFieldState, zHandoverKind } from "@orchesh/shared";
import { type Session, browserLabel, getSession } from "./device.ts";
import { buildDispatch } from "./dispatch-ui.ts";
import { type EvidenceView, getEvidence } from "./evidence-ui.ts";
import { type GateView, getGate } from "./gate-ui.ts";
import {
  PAIR_CODE,
  PREPARE_CHECK,
  type PanelMessage,
  type PanelReply,
  type Sheet,
  type SheetState,
  zPanelReply,
} from "./messages.ts";
import { SHEET_STATE_KEY, copyValue, fetchSheet, getSheetState } from "./prepare.ts";
import { type RunView, getRunView } from "./run-ui.ts";
import { type TeachView, getTeach } from "./teach-ui.ts";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing in sidepanel.html`);
  return el as T;
}

const list = byId<HTMLUListElement>("hosts");
const status = byId<HTMLParagraphElement>("status");
const deviceHeading = byId<HTMLHeadingElement>("device-h");
const deviceStatus = byId<HTMLParagraphElement>("device-status");
const unpaired = byId<HTMLDivElement>("unpaired");
const paired = byId<HTMLDivElement>("paired");
const pairedAs = byId<HTMLParagraphElement>("paired-as");
const form = byId<HTMLFormElement>("pair-form");
const labelInput = byId<HTMLInputElement>("pair-label");
const codeInput = byId<HTMLInputElement>("pair-code");
const conn = byId<HTMLSpanElement>("conn");
const live = byId<HTMLParagraphElement>("live");
const noRun = byId<HTMLElement>("no-run");
const who = byId<HTMLDivElement>("who");
const dispatchBox = byId<HTMLDivElement>("dispatch");
const whoImg = byId<HTMLImageElement>("who-img");
const runHeading = byId<HTMLHeadingElement>("run-h");
const whoSub = byId<HTMLSpanElement>("who-sub");
const progress = byId<HTMLUListElement>("progress");
const progressTitle = byId<HTMLSpanElement>("progress-title");
const progressBar = byId<HTMLDivElement>("progress-bar");
const progressFill = byId<HTMLDivElement>("progress-fill");
const progressReadout = byId<HTMLSpanElement>("progress-readout");
const turn = byId<HTMLElement>("your-turn");
const turnHeading = byId<HTMLHeadingElement>("turn-h");
const turnTitle = byId<HTMLParagraphElement>("turn-title");
const turnText = byId<HTMLParagraphElement>("turn-text");
const turnKind = byId<HTMLSpanElement>("turn-kind");
const stuck = byId<HTMLElement>("stuck");
const stuckHeading = byId<HTMLHeadingElement>("stuck-h");
const stuckTitle = byId<HTMLParagraphElement>("stuck-title");
const stuckSeen = byId<HTMLSpanElement>("stuck-seen");
const taken = byId<HTMLElement>("taken");
const takenHeading = byId<HTMLHeadingElement>("taken-h");
const steps = byId<HTMLElement>("steps");
const stepsHeading = byId<HTMLHeadingElement>("steps-h");
const stepsList = byId<HTMLUListElement>("steps-list");
const foot = byId<HTMLElement>("foot");
const primary = byId<HTMLButtonElement>("btn-primary");
const pauseButton = byId<HTMLButtonElement>("btn-pause");
const takeOverButton = byId<HTMLButtonElement>("btn-takeover");
const redoButton = byId<HTMLButtonElement>("btn-redo");
const skipButton = byId<HTMLButtonElement>("btn-skip");
const stopButton = byId<HTMLButtonElement>("btn-stop");
const evidenceSection = byId<HTMLElement>("evidence");
const evidenceState = byId<HTMLParagraphElement>("evidence-state");
const evidenceText = byId<HTMLParagraphElement>("evidence-text");
const evidenceMissed = byId<HTMLParagraphElement>("evidence-missed");
const sheetSection = byId<HTMLElement>("sheet");
const sheetProgress = byId<HTMLParagraphElement>("sheet-progress");
const sheetLive = byId<HTMLParagraphElement>("sheet-live");
const sheetFields = byId<HTMLDivElement>("sheet-fields");
const teachSection = byId<HTMLElement>("teach");
const teachHeading = byId<HTMLHeadingElement>("teach-h");
const teachState = byId<HTMLParagraphElement>("teach-state");
const teachCount = byId<HTMLParagraphElement>("teach-count");
const teachStop = byId<HTMLButtonElement>("teach-stop");
const teachLive = byId<HTMLParagraphElement>("teach-live");
byId<HTMLAnchorElement>("app-link").href = APP_ORIGIN;
labelInput.value = browserLabel(); // same default as automatic pairing (D-96); the user may change it

// D-96 site access `all`: the browser granted https sites at install, so there is no Allow click. The card is a
// read-only list of the sites the server allows (from the user's site rules), with a link to change them there.
if (SITE_ACCESS_ALL) {
  const note = byId<HTMLParagraphElement>("sites-note");
  const link = document.createElement("a");
  link.href = RULES_PAGE;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = "link small";
  link.textContent = "Settings › Site rules";
  note.replaceChildren("Orchesh works only on these sites, from your site rules. A new site is added when you confirm its rule in the app. Change them in ", link, ".");
}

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

async function ask(msg: PanelMessage): Promise<PanelReply> {
  const reply = zPanelReply.safeParse(await chrome.runtime.sendMessage(msg).catch(() => null));
  return reply.success ? reply.data : { ok: false, error: "network" };
}

// ── allowed sites ──────────────────────────────────────────────────────────────────────────────────────────

async function row(host: string): Promise<HTMLLIElement> {
  const origins = [originPattern(host)];
  const granted = SITE_ACCESS_ALL || (await chrome.permissions.contains({ origins }));
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.className = "host";
  name.textContent = host;
  li.append(name, granted ? badge("ok", "allowed") : badge("needs", "needs your ok"));
  if (!granted) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn--primary btn--sm";
    button.textContent = "allow";
    button.setAttribute("aria-label", `Allow Orchesh on ${host}`);
    // permissions.request needs the click's user gesture: call it before any await.
    button.addEventListener("click", () => {
      void chrome.permissions.request({ origins }).then((ok) => {
        say(ok ? "ok" : "dim", ok ? `Allowed on ${host}.` : `Not allowed on ${host}.`);
        void render(false);
        byId<HTMLHeadingElement>("sites-h").focus();
      });
    });
    li.append(button);
  }
  return li;
}

async function render(announce = true): Promise<void> {
  if (!(await getSession()).device) {
    list.replaceChildren();
    say("dim", "Pair this browser to see allowed sites.");
    return;
  }
  if (announce) say("dim", "Loading allowed sites…");
  const hosts = await fetchAllowlist();
  if (hosts === null) {
    list.replaceChildren();
    say("error", "Could not reach Orchesh. No site is allowed.");
    return;
  }
  list.replaceChildren(...(await Promise.all(hosts.map(row))));
  if (hosts.length === 0) say("dim", "No sites are allowed yet.");
  else if (announce) status.replaceChildren();
}

function renderDevice(s: Session): void {
  unpaired.hidden = s.device !== undefined;
  paired.hidden = s.device === undefined;
  if (s.device) pairedAs.replaceChildren(badge("ok", `paired as ${s.device.label}`));
}

// ── run area ───────────────────────────────────────────────────────────────────────────────────────────────

// Plain, specific copy per gate kind (U6). Every kind is a human step (R1/R4); brass = needs you.
const G = zHandoverKind.enum;
const GATE_COPY: Record<HandoverKind, { word: string; title: string; text: string }> = {
  [G.LOGIN]: { word: "login", title: "Log in on this page", text: "Type your user ID and password yourself." },
  [G.CAPTCHA]: { word: "captcha", title: "Type the captcha on this page", text: "Type the characters shown in the captcha image." },
  [G.OTP]: { word: "otp", title: "Enter the OTP in this page", text: "Type the one-time password sent to the registered mobile or email." },
  [G.AADHAAR]: { word: "aadhaar", title: "Complete the Aadhaar check on this page", text: "Do the Aadhaar OTP or e-Sign on the page." },
  [G.GSK]: { word: "gsk visit", title: "Book or attend the GSK visit", text: "Book or attend the GST Suvidha Kendra biometric visit, then come back." },
  [G.DSC]: { word: "dsc", title: "Sign with your DSC on this page", text: "Plug in the DSC token and sign on the page." },
  [G.EVC]: { word: "evc", title: "Enter the EVC on this page", text: "Generate the EVC and type it on the page." },
  [G.PAYMENT]: { word: "payment", title: "Make the payment on this page", text: "Check the amount and pay on the page yourself." },
  [G.SUBMIT]: { word: "final submit", title: "Check every field, then submit", text: "Press the page's submit button yourself." },
  [G.BLOCKED]: { word: "blocked", title: "Orchesh could not do this step", text: "Do it on the page, or stop the run." },
  [G.MISSING_DATA]: { word: "missing data", title: "A value is missing", text: "Enter it on the page, or add it to the session in the app." },
  [G.PORTAL_DOWN]: { word: "site down", title: "The site is not responding", text: "Wait until it works again, then continue." },
};
// A hand-over at a guarded control (A-67): the page shows no gate, but the next act is the human's.
const GUARD_COPY: Record<NonNullable<GateView["guard"]>, { word: string; title: string; text: string }> = {
  declaration: {
    word: "declaration",
    title: "Tick the declaration yourself",
    text: "Read the declaration on the page and tick it, then press the page's save or continue button. Orchesh never ticks a declaration.",
  },
  nav: {
    word: "next page",
    title: "Open the next page yourself",
    text: "Click the link or tab that opens the next step (for example the submit, signing or payment page). Orchesh never opens it for you.",
  },
};

type Screen = "none" | "running" | "paused" | "gate" | "stuck" | "taken";

function screenOf(s: Session, g: GateView | undefined, v: RunView | undefined): Screen {
  if (!s.device || !s.runId) return "none";
  if (g) return "gate";
  if (v?.runId !== s.runId) return "running";
  if (v.phase === "stuck") return "stuck";
  if (v.phase === "taken_over") return "taken";
  if (v.phase === "paused") return "paused";
  return "running";
}

const AVATAR: Record<Screen, AvatarState> = { none: "idle", running: "working", paused: "idle", gate: "waiting", stuck: "blocked", taken: "waiting" };
const MODE_WORD: Record<NonNullable<RunView["mode"]>, string> = {
  training: TERMS.training,
  replay: TERMS.replay,
  demo: TERMS.showYourself,
  prepare: "prepare + check",
};

function stepReadout(st: NonNullable<RunView["progress"]>["steps"][number]): { tone: Tone; text: string } {
  const turns = st.turns ? `, ${st.turns} ${st.turns === 1 ? "turn" : "turns"}` : "";
  if (st.state === "working") return { tone: "ok", text: st.method === "repair" ? `${TERMS.repair}${turns}` : `ai working${turns}` };
  if (st.state === "saved") return { tone: "ok", text: "done, saved" };
  if (st.state === "you") return { tone: "ok", text: "done by you, saved" };
  if (st.state === "next_gate") return { tone: "needs", text: `next: ${TERMS.gate}` };
  if (st.state === "failed") return { tone: "error", text: "failed" };
  return { tone: "ok", text: st.method === "repair" ? `ai ${TERMS.repair}${turns}` : st.method === "human" ? "you" : (st.method ?? "done") };
}

let shownScreen: Screen | undefined;
/** Run id whose dispatch diagram is on screen. */
let drawnPick: string | undefined;

function renderRun(s: Session, g: GateView | undefined, v: RunView | undefined, t: TeachView | undefined): void {
  const screen = screenOf(s, g, v);
  const view = v?.runId === s.runId ? v : undefined;
  // connection readout in the header
  if (!s.device) conn.replaceChildren(badge("dim", "not paired"));
  else if (!s.runId) conn.replaceChildren(badge("dim", "ready"));
  else if (s.conn === "open") conn.replaceChildren(badge("ok", "connected"));
  else if (s.conn === "retrying") conn.replaceChildren(badge("needs", "reconnecting"));
  else conn.replaceChildren(badge("dim", "connecting"));

  noRun.hidden = !s.device || screen !== "none" || t !== undefined;
  const on = screen !== "none";
  who.hidden = !on;
  foot.hidden = !on;
  if (on) {
    const palette = view?.who ?? "gst";
    whoImg.src = `avatars/soldier-${palette}-${AVATAR[screen]}.svg`;
    const title = view?.title ?? (view?.mode === "training" ? `new ${TERMS.subagent}` : TERMS.subagent);
    runHeading.textContent = title;
    const mode = view?.mode ? MODE_WORD[view.mode] : TERMS.run;
    const state = screen === "paused" ? "paused" : screen === "gate" || screen === "stuck" || screen === "taken" ? "needs you" : TERMS.stateLabel.working;
    whoSub.textContent = `${TERMS.run}, ${mode}, ${state}`;
  }
  // loop 7.3: the router's pick, drawn once per run (a re-render must not replay the animation or the status line).
  const pick = on ? view?.dispatch : undefined;
  const pickKey = pick ? view?.runId : undefined;
  if (pickKey !== drawnPick) {
    drawnPick = pickKey;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    dispatchBox.replaceChildren(...(pick ? [buildDispatch(document, pick, still)] : []));
  }
  dispatchBox.hidden = !pick;

  // progress + steps (server `progress` frames)
  const p = on ? view?.progress : undefined;
  progress.hidden = !p;
  steps.hidden = !p || p.steps.length === 0;
  if (p) {
    const training = view?.mode === "training";
    progressTitle.textContent = `${training ? TERMS.training : TERMS.replay}: ${view?.title ?? TERMS.subagent}`;
    progressBar.setAttribute("aria-label", progressTitle.textContent);
    const pct = p.total ? Math.min(100, Math.round((p.saved / p.total) * 100)) : undefined;
    progressBar.hidden = pct === undefined;
    if (pct !== undefined) {
      progressBar.setAttribute("aria-valuenow", String(pct));
      progressFill.style.width = `${pct}%`;
    }
    const tok = p.tokens !== undefined ? `, ${p.tokens} tok` : "";
    progressReadout.textContent = training
      ? `${p.saved} ${p.saved === 1 ? "step" : "steps"} saved${tok}`
      : `step ${p.saved}${p.total ? ` of ${p.total}` : ""}${tok}`;
    stepsHeading.textContent = training ? "now" : "steps";
    stepsList.replaceChildren(
      ...p.steps.map((st) => {
        const li = document.createElement("li");
        const text = document.createElement("div");
        text.className = "row-text";
        const name = document.createElement("span");
        name.className = "row-title";
        name.textContent = st.intent;
        const r = stepReadout(st);
        text.append(name, badge(r.tone, r.text));
        li.append(text);
        return li;
      }),
    );
  }

  // state cards
  turn.hidden = screen !== "gate";
  stuck.hidden = screen !== "stuck";
  taken.hidden = screen !== "taken";
  if (g && screen === "gate") {
    const copy = g.guard ? GUARD_COPY[g.guard] : GATE_COPY[g.kind];
    turnTitle.textContent = copy.title;
    turnText.textContent = copy.text;
    turnKind.replaceChildren(badge("needs", g.paused ? `${TERMS.gate}, ${copy.word}, paused` : `${TERMS.gate}, ${copy.word}`));
  }
  if (screen === "stuck" && view?.stuck) {
    const tries = view.stuck.tries ? ` after ${view.stuck.tries} ${view.stuck.tries === 1 ? "try" : "tries"}` : "";
    stuckTitle.textContent = view.stuck.load
      ? "The page did not load. Reload the tab or wait, then press i did it, continue."
      : `I could not do ${view.stuck.intent}${tries}.`;
    const seen = view.stuck.seen;
    stuckSeen.replaceChildren(
      seen ? badge("ok", `seen: ${seen.op.toLowerCase()}${seen.label ? `, ${seen.label}` : ""}`)
        : badge("needs", view.stuck.load ? "waiting for the page" : "waiting for your step"),
    );
  }

  // footer buttons per screen
  primary.hidden = screen === "running";
  primary.textContent =
    screen === "gate" ? TERMS.continueAfterGate
    : screen === "stuck" ? "i did it, continue"
    : screen === "taken" ? "hand back to the ai"
    : "resume";
  pauseButton.hidden = !(screen === "running" || (screen === "gate" && !g?.paused));
  takeOverButton.hidden = !(screen === "running" || screen === "paused") || view?.mode === "prepare";
  redoButton.hidden = !(screen === "stuck" && view?.stuck?.seen);
  skipButton.hidden = screen !== "stuck";

  if (screen === shownScreen) return;
  const before = shownScreen;
  shownScreen = screen;
  if (before === undefined && screen === "none") return;
  // Move focus to the new state and say it once (screen readers).
  if (screen === "gate" && g) {
    const copy = g.guard ? GUARD_COPY[g.guard] : GATE_COPY[g.kind];
    turnHeading.focus();
    say("needs", `${TERMS.gate}: ${copy.title}. ${copy.text}`, live);
  } else if (screen === "stuck" && view?.stuck) {
    stuckHeading.focus();
    say("needs", view.stuck.load ? "The page did not load. Reload the tab or wait, then press i did it, continue."
      : `I could not do ${view.stuck.intent}. Do this one step yourself. I will save it.`, live);
  } else if (screen === "taken") {
    takenHeading.focus();
    say("needs", "You have control. The AI is off.", live);
  } else if (screen === "running" && before !== undefined && before !== "none") {
    runHeading.focus();
  }
}

function setBusy(busy: boolean): void {
  for (const b of [primary, pauseButton, takeOverButton, redoButton, skipButton, stopButton]) b.disabled = busy;
}

/** Sends a run control to the worker; the worker updates storage.session and the panel re-renders from it. */
function control(msg: PanelMessage, pending: string, done: string): void {
  setBusy(true);
  say("dim", pending, live);
  void ask(msg).then((reply) => {
    setBusy(false);
    if (reply.ok) return say("ok", done, live);
    if (reply.error === "not_seen") return say("needs", "Orchesh has not seen your step yet. Do the step on the page, then press continue.", live);
    say("error", "Could not reach Orchesh. Try again.", live);
  });
}

primary.addEventListener("click", () => {
  void Promise.all([getSession(), getGate(), getRunView()]).then(([s, g, v]) => {
    const screen = screenOf(s, g, v);
    if (screen === "gate") control({ t: "continue" }, "Continuing…", "Sent. Orchesh goes on from the next page.");
    else if (screen === "stuck") control({ t: "stuck_done" }, "Saving your step…", "Your step is saved. The AI goes on from this page.");
    else control({ t: "resume" }, "Handing back…", "The AI goes on from the page as it is now.");
  });
});
pauseButton.addEventListener("click", () => control({ t: "pause" }, "Pausing…", "Paused after the current step. Press resume when you are ready."));
takeOverButton.addEventListener("click", () => {
  if (!confirm("Take over this run? The AI stops and you work in the page yourself.")) return takeOverButton.focus();
  control({ t: "take_over" }, "Taking over…", "You have control.");
});
redoButton.addEventListener("click", () => control({ t: "stuck_redo" }, "Recording again…", "Do the step on the page again."));
skipButton.addEventListener("click", () => control({ t: "skip" }, "Skipping…", "Step skipped. The AI goes on."));
stopButton.addEventListener("click", () => {
  if (!confirm("Stop this run? Orchesh will not do any more steps in it.")) return stopButton.focus();
  control({ t: "stop" }, "Stopping…", "Run stopped.");
});

// ── evidence (B5.6) ────────────────────────────────────────────────────────────────────────────────────────
// Masked screenshots need Chrome's per-tab grant, which only a toolbar click or its shortcut gives (not a click
// in this panel). Without it nothing is captured, and this section says so.
let shortcut = "";
let shownEvidence = "";

function renderEvidence(v: EvidenceView | undefined, s: Session): void {
  const view = v && v.runId === s.runId ? v : undefined;
  const key = JSON.stringify([view, shortcut]);
  if (key === shownEvidence) return; // same text again would be announced again
  shownEvidence = key;
  evidenceSection.hidden = view === undefined;
  if (!view) return;
  const icon = `click the Orchesh toolbar icon${shortcut ? ` or press ${shortcut}` : ""}`;
  if (view.state === "on") {
    say("ok", "screenshots on", evidenceState);
    evidenceText.textContent = "Orchesh covers every value field before it takes a screenshot.";
  } else if (view.state === "no_grant") {
    say("needs", "screenshots off, needs you", evidenceState);
    evidenceText.textContent = `Orchesh cannot save masked screenshots of the site tab yet. Bring the site tab to the front, then ${icon}. The browser needs this again each time the tab moves to another site.`;
  } else {
    say("needs", "screenshots off, no site tab", evidenceState);
    evidenceText.textContent = SITE_ACCESS_ALL
      ? `Open the site in a tab. Then ${icon} on that tab.`
      : `Open the site in a tab and allow it under allowed sites. Then ${icon} on that tab.`;
  }
  if (view.missed === 0) evidenceMissed.replaceChildren();
  else say("error", `${view.missed} evidence ${view.missed === 1 ? "screenshot was" : "screenshots were"} not saved in this run.`, evidenceMissed);
}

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
    hint.textContent = "Fix it in the session, then reopen this panel.";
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
    if (sheetSection.contains(document.activeElement)) runHeading.focus();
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

// ── demo / Teach (B5.8) ────────────────────────────────────────────────────────────────────────────────────
let shownTeach: TeachView["state"] | undefined;

function renderTeach(v: TeachView | undefined): void {
  if (!v) {
    if (teachSection.contains(document.activeElement)) deviceHeading.focus();
    teachSection.hidden = true;
    shownTeach = undefined;
    return;
  }
  say(v.state === "recording" ? "needs" : "dim", v.state === "recording" ? "recording your steps" : "saving the recording…", teachState);
  teachCount.textContent = `${v.events} ${v.events === 1 ? "step" : "steps"} recorded so far`;
  teachStop.disabled = v.state !== "recording";
  teachSection.hidden = false;
  if (shownTeach === v.state) return;
  if (shownTeach === undefined) teachHeading.focus();
  shownTeach = v.state;
}

teachStop.addEventListener("click", () => {
  teachStop.disabled = true;
  say("dim", "Stopping the recording…", teachLive);
  void ask({ t: "stop" }).then((reply) => {
    // On success the section closes (the worker removes its state); the result is announced in the live line.
    if (reply.ok) say("ok", "Recording stopped and sent to Orchesh. Go back to the app to check the steps.", live);
    else say("error", "The recording could not be sent to Orchesh. Start again in the app.", live);
    deviceHeading.focus();
  });
});

// ── pairing ────────────────────────────────────────────────────────────────────────────────────────────────
const PAIR_ERROR: Record<Exclude<PanelReply, { ok: true }>["error"], string> = {
  bad_code: "That code did not work. A code works once and expires; get a new one from the pairing page.",
  not_allowed: "Orchesh does not accept this extension. Ask your admin to set this extension ID on the server (EXTENSION_ORIGIN).",
  too_old: "This Orchesh extension is out of date. Update it, then pair again.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  network: "Could not reach Orchesh. Check your connection and try again.",
  not_seen: "Could not pair. Try again.",
};

byId<HTMLButtonElement>("open-pair").addEventListener("click", () => void chrome.tabs.create({ url: PAIR_PAGE }));

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const label = labelInput.value.trim();
  const code = codeInput.value.toUpperCase().replace(/[\s-]/g, "");
  labelInput.setAttribute("aria-invalid", String(label === ""));
  codeInput.setAttribute("aria-invalid", String(!PAIR_CODE.test(code)));
  if (label === "") {
    say("error", "Type a device name.", deviceStatus);
    return labelInput.focus();
  }
  if (!PAIR_CODE.test(code)) {
    say("error", "Type the 8-character code from the pairing page.", deviceStatus);
    return codeInput.focus();
  }
  const submit = form.querySelector("button")!;
  submit.disabled = true;
  say("dim", "Pairing…", deviceStatus);
  void ask({ t: "pair", code, label }).then((reply) => {
    submit.disabled = false;
    if (reply.ok) {
      codeInput.value = "";
      say("ok", "Paired.", deviceStatus);
      deviceHeading.focus();
      return;
    }
    codeInput.setAttribute("aria-invalid", "true");
    say("error", PAIR_ERROR[reply.error], deviceStatus);
    codeInput.focus();
  });
});

byId<HTMLButtonElement>("unpair").addEventListener("click", () => {
  void ask({ t: "unpair" }).then(() => deviceHeading.focus());
});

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
// the first visible text box (the pairing form) and Esc leaves a text box. Enter already sends the form.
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
  const [s, g, e, t, v] = await Promise.all([getSession(), getGate(), getEvidence(), getTeach(), getRunView()]);
  const teachView = s.device ? t : undefined;
  renderDevice(s);
  renderRun(s, g, v, teachView);
  renderEvidence(e, s);
  renderTeach(teachView);
  void loadSheet(s, v);
  if (changes?.[SHEET_STATE_KEY]) void getSheetState().then(renderTicks);
  if (!changes) return void render();
  if (!changes.device) return;
  if (!s.device && changes.device.oldValue !== undefined) say("dim", "Not paired. Orchesh cannot run in this browser until you pair it again.", deviceStatus);
  else if (s.device) deviceStatus.replaceChildren(); // paired again (automatic pairing): drop the old "not paired" line
  void render();
}

chrome.storage.session.onChanged.addListener((changes) => void renderAll(changes));
chrome.permissions.onRemoved.addListener(() => void render());
// A grant given outside this panel (Chrome's own Site access setting) shows here too.
chrome.permissions.onAdded.addListener(() => void render(false));

void chrome.commands.getAll().catch(() => []).then((commands) => {
  shortcut = commands.find((c) => c.name === "_execute_action")?.shortcut ?? "";
  void renderAll();
});
activity(); // opening the panel counts as activity and wakes the worker to reconnect a run
