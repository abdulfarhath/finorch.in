// D-158 (P5b): the small window the worker opens when the user turns "Keep files the site downloads" on in the app.
// chrome.permissions.request must run on a click in an extension page (the worker cannot ask by itself). On a click
// the browser shows its own prompt; then this window closes and the worker answers the app with the new state.
import { DOWNLOADS_TERMS } from "@orchesh/shared";
import { DOWNLOADS_PERMISSION } from "./downloads.ts";
import { grantView } from "./grant-view.ts";

const T = DOWNLOADS_TERMS.grant;
const root = document.getElementById("grant");
if (root) {
  root.replaceChildren(grantView(document));
  const close = () => window.close();
  document.getElementById("grant-allow")?.addEventListener("click", () => {
    void chrome.permissions.request(DOWNLOADS_PERMISSION).catch(() => false).then(() => {
      const said = document.getElementById("grant-said");
      if (said) said.textContent = T.done;
      setTimeout(close, 400);
    });
  });
  document.getElementById("grant-no")?.addEventListener("click", close);
}
