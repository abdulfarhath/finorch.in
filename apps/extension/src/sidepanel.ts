// Side panel. Entry point for B5.2 (pairing state) and B5.5 (steps, "Your turn", Continue/Pause/Stop) in #run.
import { fetchAllowlist, originPattern } from "./allowlist.ts";
import { APP_ORIGIN } from "./config.ts";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing in sidepanel.html`);
  return el as T;
}

const list = byId<HTMLUListElement>("hosts");
const status = byId<HTMLParagraphElement>("status");
const heading = byId<HTMLHeadingElement>("sites-h");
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

function say(tone: Tone, text: string): void {
  status.replaceChildren(badge(tone, text));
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

chrome.permissions.onRemoved.addListener(() => void render());
void render();
