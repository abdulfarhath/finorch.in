// loop 7.3: the dispatch diagram in the side panel (SPEC-2 §3.2), the same picture as the web's DispatchDiagram.
// Both draw `dispatchShapes` from @orchesh/shared; here with plain DOM. Ids and names only: never a value.
// The CSS (`.dd`) is the same block as the web's hallmark.css; reduced motion shows the final state.
import { type DispatchInput, type DispatchShape, type DispatchSrc, dispatchColour, dispatchLayout, dispatchShapes, dispatchStatus } from "@orchesh/shared";

const SVG_NS = "http://www.w3.org/2000/svg";

/** The part of `document` the builder uses (a fake one in the test). */
export type DispatchDoc = Pick<Document, "createElementNS" | "createElement">;

/** Mascot files in the extension package (`static/avatars/`, lane B names). */
export const panelAvatarSrc: DispatchSrc = (role, palette = "gst") =>
  role === "orchestrator" ? "avatars/orchestrator.svg" : `avatars/agent-${palette}.svg`;

function draw(doc: DispatchDoc, s: DispatchShape): Element {
  const el = doc.createElementNS(SVG_NS, s.tag);
  for (const [k, v] of Object.entries(s.attrs)) el.setAttribute(k, String(v));
  if (s.text !== undefined) el.textContent = s.text;
  for (const c of s.children ?? []) el.append(draw(doc, c));
  return el;
}

/** `<div class="dd">` with the SVG and the one status line. `still` = skip the animation. */
export function buildDispatch(doc: DispatchDoc, input: DispatchInput, still: boolean): HTMLElement {
  const root = doc.createElement("div");
  root.setAttribute("class", still ? "dd dd-still" : "dd");
  const l = dispatchLayout(input);
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${l.width} ${l.height}`);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const s of dispatchShapes(input, panelAvatarSrc)) svg.append(draw(doc, s));
  const status = doc.createElement("p");
  status.setAttribute("class", "dd-status");
  status.setAttribute("role", "status");
  const dot = doc.createElement("span");
  dot.setAttribute("class", "dd-dot");
  dot.setAttribute("aria-hidden", "true");
  dot.setAttribute("style", `background: ${dispatchColour(l.palette)}`);
  const words = doc.createElement("span");
  words.textContent = dispatchStatus(input);
  status.append(dot, words);
  root.append(svg, status);
  return root;
}
