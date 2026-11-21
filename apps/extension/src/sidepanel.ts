// Side panel. Pairing state (B5.2) and allowed sites; B5.5 adds steps, "Your turn", Continue/Pause/Stop in #run.
// Reads the device state from chrome.storage.session (never shows the token); every action goes to the worker.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN, PAIR_PAGE } from "./config.ts";
import { type Session, getSession } from "./device.ts";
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
  void getSession().then((s) => {
    renderDevice(s);
    renderRun(s);
    if (!changes.device) return;
    if (!s.device && changes.device.oldValue !== undefined) say("dim", "Not paired. Orchesh cannot run in this browser until you pair it again.", deviceStatus);
    void render();
  });
});
chrome.permissions.onRemoved.addListener(() => void render());

void getSession().then((s) => {
  renderDevice(s);
  renderRun(s);
  void render();
});
activity(); // opening the panel counts as activity and wakes the worker to reconnect a run
