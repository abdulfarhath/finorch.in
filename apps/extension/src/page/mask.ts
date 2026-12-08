// B5.6 evidence mask in the page (docs/03 §5: "masked by field role, in extension"). Before the worker calls
// captureVisibleTab it asks for `on`: opaque boxes cover every value field of the current snapshot (ids from the
// worker), every value-bearing element the DOM has, every iframe (snapshots are top frame only) and every text
// that looks like a value. `off` removes the boxes and says whether the layout stayed the same while they were
// up; if not, the worker drops the image. Fail closed: any error = no mask = no screenshot.
// Replies carry no page text.
import { z } from "zod";
import { textHash } from "@orchesh/snapshot";
import { epoch, maskView, refs } from "./snapshot.ts";
import { secretFocus } from "./vision.ts";

const zMaskRequest = z.discriminatedUnion("op", [
  z.strictObject({
    type: z.literal("mask"),
    op: z.literal("on"),
    /** Snapshot epoch the ids belong to; must be the page's current epoch. */
    epoch: z.int().min(0),
    /** Snapshot ids of value fields (textbox, combobox, file, secret) and of elements whose text the snapshot did not keep. */
    ids: z.array(z.int().min(0)).max(20000),
    /** Q6: a screenshot for a model: black boxes, every input / frame / canvas, no capture while a secret field has the focus. */
    vision: z.literal(true).optional(),
  }),
  z.strictObject({ type: z.literal("mask"), op: z.literal("off") }),
  /** Q6: the boxes as the page lays them out now (layer still up): the worker compares them with the boxes it drew. */
  z.strictObject({ type: z.literal("mask"), op: z.literal("probe"), vision: z.literal(true) }),
  /** Q6: what has the focus (secret / frame / none). */
  z.strictObject({ type: z.literal("mask"), op: z.literal("focus") }),
]);
export type MaskRequest = z.infer<typeof zMaskRequest>;
type MaskReply = { ok: boolean; boxes?: Box[]; dpr?: number; ids?: number[]; focus?: "secret" | "frame" | "none"; view?: string };

// Same patterns as VALUE_RE in packages/snapshot/src/core.ts (not exported there).
// shortcut: value regex copied from packages/snapshot — upgrade: export VALUE_RE / looksLikeValue from @orchesh/snapshot and import it
const VALUE_RE = [
  /[A-Z]{5}\d{4}[A-Z]/, // PAN (also inside GSTIN)
  /[A-Z]{4}0[A-Z0-9]{6}/, // IFSC
  /\d{6,}/, // Aadhaar, mobile, account no, TRN/ARN, PIN code
  /\d{4}[ -]\d{4}[ -]\d{4}/, // spaced Aadhaar
  /[^\s@]+@[^\s@]+\.[^\s@]+/, // email
];
const looksLikeValue = (t: string) => VALUE_RE.some((re) => re.test(t));

// Value-bearing elements found in the DOM, beside the snapshot ids (defence in depth). Checkbox/radio are states, not values.
const FIELDS =
  'input:not([type=hidden i]):not([type=submit i]):not([type=button i]):not([type=reset i]):not([type=image i]):not([type=checkbox i]):not([type=radio i]),' +
  'textarea,select,[contenteditable]:not([contenteditable=false i]),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],iframe,frame,embed,object';
// Q6: for a model's screenshot EVERY input is covered (checkbox and radio too), plus canvases (drawn inputs) and role widgets.
export const VISION_FIELDS =
  'input:not([type=hidden i]):not([type=submit i]):not([type=button i]):not([type=reset i]):not([type=image i]),' +
  'textarea,select,[contenteditable]:not([contenteditable=false i]),[role=textbox],[role=searchbox],[role=combobox],[role=listbox],[role=spinbutton],' +
  'iframe,frame,embed,object,canvas,' +
  // Pictures: a captcha image or an uploaded document's thumbnail (blob: / data:) is a value too. Every one is covered.
  'img,picture,video,svg image';
/** A parent whose whole text is at most this long is covered whole when its text looks like a value (values split over tags). */
const PARENT_TEXT_MAX = 400;
const PAD = 2;
const AUTO_OFF_MS = 5000;

type Box = [number, number, number, number];

/** Open shadow roots are searched this many levels deep (Flowprint `fields.js` SHADOW_DEPTH). */
export const SHADOW_DEPTH = 10;
const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** `querySelectorAll` that also looks inside open shadow roots (ported from Flowprint `queryDeep`). */
export function queryDeep(root: ParentNode, selector: string, depth = 0): Element[] {
  const out = Array.from(root.querySelectorAll(selector));
  if (depth >= SHADOW_DEPTH) return out;
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (el === host) continue; // the mask layer's own root is not page content
    const sr = el.shadowRoot ?? rootOf(el); // a closed root is entered where the browser lets a content script (chrome.dom)
    if (sr) out.push(...queryDeep(sr, selector, depth + 1));
  }
  return out;
}

/** Every text node under `root`, open shadow roots included (same depth cap). A stack, not recursion: deep pages. */
export function textNodesDeep(root: Node): Text[] {
  const out: Text[] = [];
  const stack: [Node, number][] = [[root, 0]];
  for (let top = stack.pop(); top; top = stack.pop()) {
    const [n, depth] = top;
    if (n === host) continue;
    if (n.nodeType === TEXT_NODE) {
      out.push(n as Text);
      continue;
    }
    const shadow = (n as Element).shadowRoot ?? (n.nodeType === ELEMENT_NODE ? rootOf(n as Element) : null);
    if (shadow && depth < SHADOW_DEPTH) stack.push([shadow, depth + 1]);
    for (const c of Array.from(n.childNodes)) stack.push([c, depth]);
  }
  return out;
}

const rectBox = (r: DOMRect): Box | null =>
  r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
    ? [Math.floor(r.left) - PAD, Math.floor(r.top) - PAD, Math.ceil(r.width) + 2 * PAD, Math.ceil(r.height) + 2 * PAD]
    : null;

/** Chrome's content-script API: the shadow root of an element, open OR closed (null when none). */
const rootOf = (e: Element): ShadowRoot | null => {
  try {
    return (globalThis as unknown as { chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } } }).chrome?.dom?.openOrClosedShadowRoot?.(e) ?? null;
  } catch {
    return null;
  }
};

/**
 * Q6: hosts of a CLOSED shadow root (page script cannot read it, so it may hold any input): the whole host box is covered.
 * With `chrome.dom.openOrClosedShadowRoot` the closed ones are known exactly; without it, a custom element (tag has a dash)
 * that shows nothing in the light DOM is treated as one (fail closed).
 */
function closedShadowHosts(): Element[] {
  const hasApi = typeof (globalThis as unknown as { chrome?: { dom?: unknown } }).chrome?.dom === "object";
  const out: Element[] = [];
  // Every open root is walked too: a closed root can sit inside an open one. With the API a closed root is entered by
  // queryDeep / textNodesDeep, so its inputs are boxed one by one and the host is covered whole as well (belt and braces);
  // without it the host is all we can cover.
  const scan = (root: ParentNode, depth: number): void => {
    for (const e of Array.from(root.querySelectorAll("*"))) {
      if (e === host) continue;
      if (e.shadowRoot) {
        if (depth < SHADOW_DEPTH) scan(e.shadowRoot, depth + 1);
      } else if (hasApi ? rootOf(e) !== null : e.tagName.includes("-") && e.childElementCount === 0 && !(e.textContent ?? "").trim()) out.push(e);
    }
  };
  scan(document, 0);
  return out;
}

/** Q6: every element a CSS background-image paints (a captcha or a document thumbnail can be a background): all are covered. */
function withBackgroundImage(): Element[] {
  const out: Element[] = [];
  for (const e of queryDeep(document, "*")) {
    if (e === host) continue;
    try {
      if (/url\(/i.test(getComputedStyle(e).backgroundImage)) out.push(e);
    } catch {
      out.push(e); // cannot tell: cover it
    }
  }
  return out;
}

/** Q6: the view the boxes were laid out for: scroll, zoom/pixel ratio, viewport. Any change after the capture drops the image. */
export const viewSig = (): string => `${scrollX},${scrollY},${devicePixelRatio},${innerWidth},${innerHeight},${globalThis.visualViewport?.scale ?? 1}`;

const norm = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Text a picture may show (R3): its hash is in the page's static set, or its nearest snapshot-owned element is kept AND the
 * text is part of that element's label (the model reads exactly that). Descendant text the label does not hold (a chat
 * row's preview, a badge count) never reaches the table, so it is boxed. A dynamic element is boxed whole already.
 */
function isStaticText(n: Text): boolean {
  const t = n.nodeValue ?? "";
  if (maskView.statics.has(textHash(t))) return true;
  const mine = norm(t);
  for (let e: Node | null = n.parentNode, d = 0; e && d < 200; e = e.parentNode ?? (e as ShadowRoot).host ?? null, d++) {
    const label = maskView.kept.get(e as Element);
    if (label !== undefined) return mine !== "" && norm(label).includes(mine);
    if (maskView.dyn.has(e as Element)) return false;
  }
  return false;
}

/** Boxes (viewport px) to cover, sorted so two calls can be compared. `vision`: the wider set for a model's screenshot. */
export function boxes(ids: readonly number[], vision = false): Box[] {
  const els = new Set<Element>(queryDeep(document, vision ? VISION_FIELDS : FIELDS));
  if (vision) for (const e of closedShadowHosts()) els.add(e);
  for (const id of ids) {
    const el = refs[id];
    if (el) els.add(el);
  }
  if (vision) for (const el of withBackgroundImage()) els.add(el);
  if (vision) for (const el of maskView.dyn) els.add(el); // dynamic page text: never static (R3)
  const out: (Box | null)[] = [];
  for (const el of els) if (el.isConnected) for (const r of Array.from(el.getClientRects())) out.push(rectBox(r));
  const range = document.createRange();
  for (const n of textNodesDeep(document.body)) {
    // White space between tags is no value. Without this, the gap between two blocks made their container (on a
    // short page: the whole body) the "parent", and one value anywhere boxed the entire page (blank receipt).
    if (!n.nodeValue?.trim()) continue;
    const parent = n.parentElement;
    if (vision && !isStaticText(n)) {
      // A picture shows only static page text (R3): any text the snapshot did not keep as a label or static hash is boxed.
      range.selectNodeContents(n);
      const rs = Array.from(range.getClientRects());
      for (const r of rs.length ? rs : parent ? Array.from(parent.getClientRects()) : []) out.push(rectBox(r));
      continue;
    }
    const whole = parent?.textContent ?? "";
    if (parent && whole.length <= PARENT_TEXT_MAX && looksLikeValue(whole)) {
      for (const r of Array.from(parent.getClientRects())) out.push(rectBox(r));
    } else if (looksLikeValue(n.nodeValue ?? "")) {
      range.selectNodeContents(n);
      for (const r of Array.from(range.getClientRects())) out.push(rectBox(r));
    }
  }
  return out.filter((b): b is Box => b !== null).sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3]);
}

let host: HTMLElement | null = null;
let shown = "";
let shownIds: readonly number[] = [];
let shownVision = false;
let shownView = "";
let timer: ReturnType<typeof setTimeout> | undefined;

function remove(): void {
  clearTimeout(timer);
  host?.remove();
  host = null;
  shown = "";
  shownIds = [];
  shownVision = false;
  shownView = "";
}

const imp = (css: Record<string, string>) =>
  Object.entries(css)
    .map(([k, v]) => `${k}:${v}!important`)
    .join(";");

/** Draw the boxes in the top layer (a manual popover opened last sits above page dialogs). */
function on(ids: readonly number[], vision = false): void {
  remove();
  const list = boxes(ids, vision);
  const el = document.createElement("div");
  el.setAttribute("popover", "manual");
  el.setAttribute(
    "style",
    imp({
      all: "initial", position: "fixed", inset: "0", width: "100vw", height: "100vh", margin: "0", padding: "0",
      border: "0", background: "transparent", overflow: "visible", "pointer-events": "none", display: "block",
      opacity: "1", visibility: "visible", transform: "none", filter: "none", "z-index": "2147483647",
    }),
  );
  const root = el.attachShadow({ mode: "closed" });
  for (const [x, y, w, h] of list) {
    const b = document.createElement("div");
    b.setAttribute(
      "style",
      imp({ position: "absolute", left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, background: vision ? "#000000" : "#3f3f46", opacity: "1", display: "block" }),
    );
    root.append(b);
  }
  document.documentElement.append(el);
  el.showPopover();
  if (!el.matches(":popover-open")) throw new Error("mask");
  host = el;
  shown = JSON.stringify(list);
  shownIds = ids;
  shownVision = vision;
  shownView = viewSig();
  timer = setTimeout(remove, AUTO_OFF_MS); // the worker died mid-capture: never leave the page covered
}

/** Still up, still in the top layer, and the page laid out exactly as when the boxes were drawn. */
function intact(): boolean {
  return host !== null && host.isConnected && host.matches(":popover-open") && viewSig() === shownView && JSON.stringify(boxes(shownIds, shownVision)) === shown;
}

/** Q6: what has the focus, looking through open shadow roots. A frame hides its own focus, so it counts as unknown. */
function focusKind(): "secret" | "frame" | "none" {
  let a: Element | null = document.activeElement;
  for (let d = 0; a?.shadowRoot?.activeElement && d < SHADOW_DEPTH; d++) a = a.shadowRoot.activeElement;
  if (!a || a === document.body || a === document.documentElement) return "none";
  const t = a.tagName.toLowerCase();
  const at = (n: string) => a!.getAttribute(n) ?? undefined;
  // A closed shadow root hides its own focus: the host has the focus and we cannot look inside = unknown = no shot.
  if (!a.shadowRoot && rootOf(a)) return "frame";
  const secret = secretFocus({ tag: t, type: (a as HTMLInputElement).type, autocomplete: at("autocomplete"), inputmode: at("inputmode"), maxlength: at("maxlength") });
  return secret ? (t === "input" ? "secret" : "frame") : "none";
}

/** Q6: snapshot ids whose element is covered by a box: the ids the server asked for, and every field-like element. */
function maskedIds(asked: readonly number[]): number[] {
  const out = new Set<number>(asked);
  for (const [id, el] of Object.entries(refs)) if (el?.matches?.(VISION_FIELDS) || (el && maskView.dyn.has(el))) out.add(Number(id));
  return [...out].sort((a, b) => a - b);
}

const frame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

/** Runtime message handler for `{type:"mask"}` from the service worker. Other messages are ignored. */
export function onMaskMessage(msg: unknown, sender: chrome.runtime.MessageSender, sendResponse: (r: MaskReply) => void): boolean {
  if (sender.id !== chrome.runtime.id || sender.tab) return false; // only our own service worker
  if ((msg as { type?: unknown } | null)?.type !== "mask") return false;
  const req = zMaskRequest.safeParse(msg);
  if (!req.success) {
    sendResponse({ ok: false });
    return false;
  }
  if (req.data.op === "focus") {
    sendResponse({ ok: true, focus: focusKind() });
    return false;
  }
  if (req.data.op === "probe") {
    try {
      sendResponse({ ok: host !== null && host.isConnected && host.matches(":popover-open"), boxes: boxes(shownIds, true), view: viewSig() });
    } catch {
      sendResponse({ ok: false });
    }
    return false;
  }
  if (req.data.op === "off") {
    let ok = false;
    try {
      ok = intact();
    } catch {
      ok = false;
    }
    remove();
    sendResponse({ ok });
    return false;
  }
  if (req.data.epoch !== epoch) {
    sendResponse({ ok: false }); // ids belong to another snapshot
    return false;
  }
  const vision = req.data.vision === true;
  if (vision && focusKind() !== "none") {
    sendResponse({ ok: false, focus: focusKind() }); // Q6: no layer, no screenshot while a secret field or a frame has the focus
    return false;
  }
  try {
    on(req.data.ids, vision);
  } catch {
    remove();
    sendResponse({ ok: false });
    return false;
  }
  // Two frames: the boxes are painted before the worker captures.
  void frame()
    .then(frame)
    .then(() => sendResponse(vision ? { ok: intact(), boxes: JSON.parse(shown) as Box[], dpr: devicePixelRatio, view: shownView, ids: maskedIds(req.data.op === "on" ? req.data.ids : []) } : { ok: intact() }))
    .catch(() => sendResponse({ ok: false }));
  return true;
}
