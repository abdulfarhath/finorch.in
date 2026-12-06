// C3a (D-157): the small permission window for TallyPrime. ONE button: allow. The worker waits for the grant (or for
// this window to close) and then tests the link; the app shows the result. Closing the window = not allowed.
import { TALLY_TERMS } from "@orchesh/shared";
import { TALLY_ORIGINS } from "./manifest.ts";

const T = TALLY_TERMS.ask;
const el = (id: string) => document.getElementById(id) as HTMLElement;
document.title = `FINORCH: ${T.title}`;
el("title").textContent = T.title;
el("lead").textContent = T.lead;
const allow = el("allow") as HTMLButtonElement;
allow.textContent = T.allow;
// permissions.request needs the click's user gesture: call it before any await.
allow.addEventListener("click", () => {
  void chrome.permissions.request({ origins: [...TALLY_ORIGINS] }).then((ok) => {
    el("said").textContent = ok ? T.allowed : T.refused;
    if (ok) setTimeout(() => window.close(), 800);
  });
});
