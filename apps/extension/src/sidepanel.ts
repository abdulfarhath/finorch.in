// Side panel. Pairing state (B5.2), allowed sites, and "Your turn" with Continue / Pause / Stop (B5.5).
// Reads the device state from chrome.storage.session (never shows the token); every action goes to the worker.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, PAIR_PAGE } from "./config.ts";
import { type GateKind, zGateKind } from "@orchesh/shared";
import { type Session, getSession } from "./device.ts";
import { type GateView, getGate } from "./gate-ui.ts";
import { PAIR_CODE, type PanelMessage, type PanelReply, zPanelReply } from "./messages.ts";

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
const G = zGateKind.enum;
const GATE_COPY: Record<GateKind, { word: string; text: string }> = {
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

let shownGate: GateKind | undefined;

function renderGate(g: GateView | undefined, s: Session): void {
  if (!g || !s.runId) {
    if (turn.contains(document.activeElement)) runHeading.focus();
    turn.hidden = true;
    shownGate = undefined;
    return;
  }
  const copy = GATE_COPY[g.kind];
  turnKind.replaceChildren(badge("needs", g.paused ? `${copy.word}: paused` : `${copy.word}: needs you`));
  turnText.textContent = copy.text;
  pauseButton.disabled = g.paused;
  turn.hidden = false;
  if (shownGate === g.kind) return;
  shownGate = g.kind;
  turnHeading.focus();
  say("needs", `Your turn: ${copy.word}. ${copy.text}`, turnLive);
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

const PAIR_ERROR: Record<Exclude<PanelReply, { ok: true }>["error"], string> = {
  bad_code: "That code did not work. A code works once and expires; get a new one from the pairing page.",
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
  void Promise.all([getSession(), getGate()]).then(([s, g]) => {
    renderDevice(s);
    renderRun(s);
    renderGate(g, s);
    if (!changes.device) return;
    if (!s.device && changes.device.oldValue !== undefined) say("dim", "Not paired. Orchesh cannot run in this browser until you pair it again.", deviceStatus);
    void render();
  });
});
chrome.permissions.onRemoved.addListener(() => void render());

void Promise.all([getSession(), getGate()]).then(([s, g]) => {
  renderDevice(s);
  renderRun(s);
  renderGate(g, s);
  void render();
});
activity(); // opening the panel counts as activity and wakes the worker to reconnect a run
