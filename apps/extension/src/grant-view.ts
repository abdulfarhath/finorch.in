// D-158: the grant window's content (built with DOM calls: the extension CSP allows no inline script or HTML strings).
import { DOWNLOADS_TERMS } from "@orchesh/shared";

const T = DOWNLOADS_TERMS.grant;

/** Heading, one line, [allow] (the main button) and [not now], and a polite status line. */
export function grantView(doc: Document): HTMLElement {
  const box = doc.createElement("section");
  box.className = "xp-body";
  box.setAttribute("aria-labelledby", "grant-h");
  const h = doc.createElement("h1");
  h.id = "grant-h";
  h.textContent = T.title;
  const p = doc.createElement("p");
  p.textContent = T.text;
  const allow = doc.createElement("button");
  allow.type = "button";
  allow.id = "grant-allow";
  allow.className = "btn btn--primary";
  allow.textContent = T.allow;
  const no = doc.createElement("button");
  no.type = "button";
  no.id = "grant-no";
  no.className = "btn btn--ghost";
  no.textContent = T.notNow;
  const said = doc.createElement("p");
  said.id = "grant-said";
  said.setAttribute("role", "status");
  box.append(h, p, allow, no, said);
  return box;
}
