// Side panel. Pairing state (B5.2), allowed sites, "Your turn" with Continue / Pause / Stop (B5.5), the evidence
// screenshot state (B5.6), the Prepare + check field sheet with Copy buttons and state ticks (B5.7), and the Teach
// recording state with its Stop button (B5.8).
// Reads the device state from chrome.storage.session (never shows the token); every action goes to the worker.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, PAIR_PAGE } from "./config.ts";
import { type FieldState, type HandoverKind, zFieldState, zHandoverKind } from "@orchesh/shared";
import { type Session, getSession } from "./device.ts";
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
import { type TeachView, getTeach } from "./teach-ui.ts";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing in sidepanel.html`);
  return el as T;
}

const list = byId<HTMLUListElement>("hosts");
const status = byId<HTMLParagraphElement>("status");
const heading = byId<HTMLHeadingElement>("sites-h");
const deviceHeading = byId<HTMLHeadingElement>("device-h");
const deviceStatus = byId<HTMLParagraphElement>("device-status");
const unpaired = byId<HTMLDivElement>("unpaired");
const paired = byId<HTMLDivElement>("paired");
const pairedAs = byId<HTMLParagraphElement>("paired-as");
const form = byId<HTMLFormElement>("pair-form");
const labelInput = byId<HTMLInputElement>("pair-label");
const codeInput = byId<HTMLInputElement>("pair-code");
const runStatus = byId<HTMLParagraphElement>("run-status");
const runHeading = byId<HTMLHeadingElement>("run-h");
const turn = byId<HTMLElement>("your-turn");
const turnHeading = byId<HTMLHeadingElement>("turn-h");
const turnKind = byId<HTMLParagraphElement>("turn-kind");
const turnText = byId<HTMLParagraphElement>("turn-text");
const turnLive = byId<HTMLParagraphElement>("turn-live");
const continueButton = byId<HTMLButtonElement>("turn-continue");
const pauseButton = byId<HTMLButtonElement>("turn-pause");
const stopButton = byId<HTMLButtonElement>("turn-stop");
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

type Tone = "ok" | "needs" | "error" | "dim";
const ICON: Record<Tone, string> = { ok: "✓", needs: "!", error: "✕", dim: "–" };

function badge(tone: Tone, word: string): HTMLSpanElement {
  const span = document.createElement("span");
  span.className = `badge ${tone}`;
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

async function row(host: string): Promise<HTMLLIElement> {
  const origins = [originPattern(host)];
  const granted = await chrome.permissions.contains({ origins });
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.className = "host";
  name.textContent = host;
  li.append(name, granted ? badge("ok", "Allowed") : badge("needs", "Needs your OK"));
  if (!granted) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Allow";
    button.setAttribute("aria-label", `Allow Orchesh on ${host}`);
    // permissions.request needs the click's user gesture: call it before any await.
    button.addEventListener("click", () => {
      void chrome.permissions.request({ origins }).then((ok) => {
        say(ok ? "ok" : "dim", ok ? `Allowed on ${host}.` : `Not allowed on ${host}.`);
        void render(false);
        heading.focus();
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
  if (s.device) pairedAs.replaceChildren(badge("ok", `Paired as ${s.device.label}`));
}

function renderRun(s: Session): void {
  if (!s.runId) return say("dim", "No run in progress. Start a task in the Orchesh app.", runStatus);
  if (s.conn === "open") return say("ok", "Connected to the run.", runStatus);
  if (s.conn === "retrying") return say("needs", "Connection lost. Reconnecting…", runStatus);
  say("dim", "Connecting to the run…", runStatus);
}

// Plain, specific copy per gate kind (U6). Every kind is a human step (R1); amber = needs you.
const G = zHandoverKind.enum;
const GATE_COPY: Record<HandoverKind, { word: string; text: string }> = {
  [G.LOGIN]: { word: "Log in", text: "Log in to the portal on the page. Type your user ID and password yourself." },
  [G.CAPTCHA]: { word: "Captcha", text: "Type the characters shown in the captcha image." },
  [G.OTP]: { word: "OTP", text: "Type the one-time password sent to the registered mobile or email." },
  [G.AADHAAR]: { word: "Aadhaar", text: "Complete the Aadhaar authentication (OTP or e-Sign) on the page." },
  [G.GSK]: { word: "GSK visit", text: "Book or attend the GST Suvidha Kendra biometric visit, then come back." },
  [G.DSC]: { word: "DSC", text: "Plug in the DSC token and sign on the page." },
  [G.EVC]: { word: "EVC", text: "Generate the EVC and type it on the page." },
  [G.PAYMENT]: { word: "Payment", text: "Check the amount and make the payment on the page." },
  [G.SUBMIT]: { word: "Final submit", text: "Check every field, then press Submit on the page yourself." },
  [G.BLOCKED]: { word: "Blocked", text: "Orchesh could not do this step. Do it on the page, or stop the run." },
  [G.MISSING_DATA]: { word: "Missing data", text: "A value is missing or not valid. Enter it on the page or add it to the client profile." },
  [G.PORTAL_DOWN]: { word: "Portal down", text: "The portal is not responding. Wait until it works again, then press Continue." },
};
// A hand-over at a guarded control (A-67): the page shows no gate, but the next act is the human's.
const GUARD_COPY: Record<NonNullable<GateView["guard"]>, { word: string; text: string }> = {
  declaration: {
    word: "Declaration",
    text: "Read the declaration on the page and tick it yourself, then press the page's save or continue button. Orchesh never ticks a declaration.",
  },
  nav: {
    word: "Open the next page",
    text: "Click the link or tab on the page that opens the next step (for example the submit, signing or payment page) yourself. Orchesh never opens it for you.",
  },
};

let shownGate: string | undefined;

function renderGate(g: GateView | undefined, s: Session): void {
  if (!g || !s.runId) {
    if (turn.contains(document.activeElement)) runHeading.focus();
    turn.hidden = true;
    shownGate = undefined;
    return;
  }
  const copy = g.guard ? GUARD_COPY[g.guard] : GATE_COPY[g.kind];
  turnKind.replaceChildren(badge("needs", g.paused ? `${copy.word}: paused` : `${copy.word}: needs you`));
  turnText.textContent = copy.text;
  pauseButton.disabled = g.paused;
  turn.hidden = false;
  if (shownGate === `${g.kind}|${g.guard ?? ""}`) return;
  shownGate = `${g.kind}|${g.guard ?? ""}`;
  turnHeading.focus();
  say("needs", `Your turn: ${copy.word}. ${copy.text}`, turnLive);
}

// B5.6: masked screenshots need Chrome's per-tab grant, which only a toolbar click or its shortcut gives (not a
// click in this panel). Without it nothing is captured, and this section says so.
let shortcut = "";
let shownEvidence = "";

function renderEvidence(v: EvidenceView | undefined, s: Session): void {
  const view = v && v.runId === s.runId ? v : undefined;
  const key = JSON.stringify([view, shortcut]);
  if (key === shownEvidence) return; // same text again would be announced again
  shownEvidence = key;
  evidenceSection.hidden = view === undefined;
  if (!view) return;
  evidenceSection.classList.toggle("turn", view.state !== "on");
  const icon = `click the Orchesh toolbar icon${shortcut ? ` or press ${shortcut}` : ""}`;
  if (view.state === "on") {
    say("ok", "Screenshots on", evidenceState);
    evidenceText.textContent = "Orchesh covers every value field before it takes a screenshot.";
  } else if (view.state === "no_grant") {
    say("needs", "Screenshots off: needs you", evidenceState);
    evidenceText.textContent = `Orchesh cannot save masked screenshots of the portal tab yet. Bring the portal tab to the front, then ${icon}. The browser needs this again each time the portal moves to another site.`;
  } else {
    say("needs", "Screenshots off: no portal tab", evidenceState);
    evidenceText.textContent = `Open the portal in a tab and allow its site under Allowed sites. Then ${icon} on that tab.`;
  }
  if (view.missed === 0) evidenceMissed.replaceChildren();
  else say("error", `${view.missed} evidence ${view.missed === 1 ? "screenshot was" : "screenshots were"} not saved in this run.`, evidenceMissed);
}

function setTurnBusy(busy: boolean): void {
  for (const b of [continueButton, pauseButton, stopButton]) b.disabled = busy;
}

/** Sends a run control to the worker; the worker updates the gate key and the panel re-renders from it. */
function control(msg: PanelMessage, pending: string, done: string, focus: HTMLElement): void {
  setTurnBusy(true);
  say("dim", pending, turnLive);
  void ask(msg).then(async (reply) => {
    setTurnBusy(false);
    renderGate(await getGate(), await getSession());
    if (!reply.ok) return say("error", "Could not reach Orchesh. Try again.", turnLive);
    say("ok", done, turnLive);
    focus.focus();
  });
}

continueButton.addEventListener("click", () =>
  control({ t: "continue" }, "Continuing…", "Sent. Orchesh goes on with the run.", runHeading),
);
pauseButton.addEventListener("click", () =>
  control({ t: "pause" }, "Pausing…", "Paused. Press Continue when you are ready.", continueButton),
);
stopButton.addEventListener("click", () => {
  if (!confirm("Stop this run? Orchesh will not do any more steps in it.")) return stopButton.focus();
  control({ t: "stop" }, "Stopping…", "Run stopped.", runHeading);
});

// Prepare + check (B5.7). The sheet holds labels and bind names only; values are fetched one per Copy click.
type SheetField = Sheet["fields"][number];
const F = zFieldState.enum;
// Tick per field state (U3). Amber = needs you: the field is still empty.
const TICK: Record<FieldState, { tone: Tone; word: string }> = {
  [F.filled]: { tone: "ok", word: "Filled" },
  [F.empty]: { tone: "needs", word: "Empty" },
  [F.error]: { tone: "error", word: "Error" },
  [F.disabled]: { tone: "dim", word: "Disabled" },
};

/** Sheet of the active run; `fields: null` = the run is not in Prepare + check mode. */
let sheet: { runId: string; fields: SheetField[] | null } | undefined;
let sheetLoading: string | undefined;
const ticks = new Map<string, HTMLElement>();

function fieldRow(runId: string, f: SheetField): HTMLLIElement {
  const li = document.createElement("li");
  const text = document.createElement("div");
  text.className = "field";
  const label = document.createElement("span");
  label.textContent = f.label;
  const bind = document.createElement("code");
  bind.textContent = f.bind;
  text.append(label, bind);
  const tick = document.createElement("span");
  ticks.set(f.bind, tick);
  li.append(text, tick);
  if (!f.valid) {
    // Copying a value that failed its validator only moves the error to the portal.
    const hint = document.createElement("span");
    hint.className = "dim";
    hint.textContent = "Fix it in the client profile, then reopen this panel.";
    text.append(hint);
    li.append(badge("needs", "Not valid"));
    return li;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.className = "secondary";
  button.textContent = "Copy";
  button.setAttribute("aria-label", `Copy ${f.label}`);
  // The clipboard write needs the click's focus and activation: start the copy in the handler itself.
  button.addEventListener("click", () => {
    button.disabled = true;
    void copyValue(runId, f.bind).then((ok) => {
      button.disabled = false;
      button.focus();
      // Never announce or show the value: the label only.
      if (ok) say("ok", `Copied ${f.label}. Paste it into the field on the page.`, sheetLive);
      else say("error", `Could not copy ${f.label}. Press Copy again.`, sheetLive);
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
      out.push(ul);
    }
    ul.append(fieldRow(sheet!.runId, f));
  }
  sheetFields.replaceChildren(...out);
  if (fields.length === 0) say("dim", "This run has no fields to fill.", sheetLive);
  sheetSection.hidden = false;
}

/** Ticks only: rows are not rebuilt, so focus stays on the Copy button the user pressed. */
function renderTicks(state: SheetState): void {
  if (!sheet?.fields) return;
  let filled = 0;
  let here = 0;
  for (const [bind, el] of ticks) {
    const st = state[bind];
    if (st) here += 1;
    if (st === F.filled) filled += 1;
    const t = st ? TICK[st] : { tone: "dim" as const, word: "Not on this page" };
    el.replaceChildren(badge(t.tone, t.word));
  }
  // The states come from the portal page in front only: count this page's fields, not the whole run.
  const rest = ticks.size - here;
  const other = rest === 0 ? "" : ` ${rest} other ${rest === 1 ? "field is" : "fields are"} not on this page.`;
  sheetProgress.textContent = here === 0
    ? `None of the ${ticks.size} fields is on this page.`
    : `On this page: ${filled} of ${here} ${here === 1 ? "field" : "fields"} filled.${other}`;
}

/** Fetch the sheet once per run. A failed fetch is retried on the next storage change or panel open. */
async function loadSheet(s: Session): Promise<void> {
  const runId = s.device ? s.runId : undefined;
  if (!runId) {
    if (sheet) {
      sheet = undefined;
      buildSheet();
    }
    return;
  }
  if (sheet?.runId === runId || sheetLoading === runId) return;
  sheetLoading = runId;
  const got = await fetchSheet(runId);
  sheetLoading = undefined;
  if ((await getSession()).runId !== runId || !got) return;
  sheet = { runId, fields: got.mode === PREPARE_CHECK ? got.fields : null };
  buildSheet();
  renderTicks(await getSheetState());
}

// Teach (B5.8): the app starts a recording; the user stops it here or in the app. No event content is shown.
let shownTeach: TeachView["state"] | undefined;

function renderTeach(v: TeachView | undefined): void {
  if (!v) {
    if (teachSection.contains(document.activeElement)) runHeading.focus();
    teachSection.hidden = true;
    shownTeach = undefined;
    return;
  }
  say(v.state === "recording" ? "needs" : "dim", v.state === "recording" ? "Recording your steps" : "Saving the recording…", teachState);
  teachCount.textContent = `${v.events} ${v.events === 1 ? "step" : "steps"} recorded so far.`;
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
    // On success the section closes (the worker removes its state); the result is announced in the Run section.
    if (reply.ok) say("ok", "Recording stopped and sent to Orchesh. Go back to the app to check the steps.", turnLive);
    else say("error", "The recording could not be sent to Orchesh. Start Teach again in the app.", turnLive);
    runHeading.focus();
  });
});

const PAIR_ERROR: Record<Exclude<PanelReply, { ok: true }>["error"], string> = {
  bad_code: "That code did not work. A code works once and expires; get a new one from the pairing page.",
  not_allowed: "Orchesh does not accept this extension. Ask your admin to set this extension ID on the server (EXTENSION_ORIGIN).",
  too_old: "This Orchesh extension is out of date. Update it, then pair again.",
  rate_limited: "Too many tries. Wait a minute, then try again.",
  network: "Could not reach Orchesh. Check your connection and try again.",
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

chrome.storage.session.onChanged.addListener((changes) => {
  void Promise.all([getSession(), getGate(), getEvidence(), getTeach()]).then(([s, g, e, t]) => {
    renderDevice(s);
    renderRun(s);
    renderGate(g, s);
    renderEvidence(e, s);
    renderTeach(s.device ? t : undefined);
    void loadSheet(s);
    if (changes[SHEET_STATE_KEY]) void getSheetState().then(renderTicks);
    if (!changes.device) return;
    if (!s.device && changes.device.oldValue !== undefined) say("dim", "Not paired. Orchesh cannot run in this browser until you pair it again.", deviceStatus);
    void render();
  });
});
chrome.permissions.onRemoved.addListener(() => void render());
// A grant given outside this panel (Chrome's own Site access setting) shows here too.
chrome.permissions.onAdded.addListener(() => void render(false));

void Promise.all([getSession(), getGate(), getEvidence(), getTeach(), chrome.commands.getAll().catch(() => [])]).then(([s, g, e, t, commands]) => {
  shortcut = commands.find((c) => c.name === "_execute_action")?.shortcut ?? "";
  renderDevice(s);
  renderRun(s);
  renderGate(g, s);
  renderEvidence(e, s);
  renderTeach(s.device ? t : undefined);
  void loadSheet(s);
  void render();
});
activity(); // opening the panel counts as activity and wakes the worker to reconnect a run
