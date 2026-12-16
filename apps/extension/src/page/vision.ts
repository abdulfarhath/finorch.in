// Q6 (D-vision: masked screenshots): the pure parts of a screenshot for a model. No DOM, no chrome.* here, so a test can
// drive every rule with fakes. The content script (mask.ts) draws the boxes; the worker (background.ts) calls
// `captureMasked` with the real pieces.
//
//  - the boxes: every input / textarea / select / contenteditable / password-OTP-card field, every iframe (cross-origin: the
//    whole frame box), every canvas, every closed-shadow custom element, every element that holds a typed value;
//  - no screenshot while a secret field (or a frame, which hides its own focus) has the focus: browser autofill UI is
//    outside the page and not coverable;
//  - after the capture the boxes are computed AGAIN while still drawn: any box moved or new = the image is dropped and the
//    page masked and captured once more; still not stable = no screenshot;
//  - the captured pixels are checked black inside every box (@orchesh/snapshot verifyBlack) before the image leaves the worker.

export type Box = readonly [number, number, number, number];
export type VisionFail = "focused_secret" | "mask_failed" | "capture_failed" | "moved" | "not_black";

export interface VisionIo<I> {
  /** What has the focus: a secret field (password / OTP / card), a frame (cannot be inspected), or anything else. */
  focus(): Promise<"secret" | "frame" | "none">;
  /** Draw the boxes (an opaque black layer) and return them, or null when drawing failed. */
  draw(): Promise<Box[] | null>;
  /** The boxes now, recomputed while the layer is still up (to see moves). */
  probe(): Promise<Box[] | null>;
  remove(): Promise<void>;
  capture(): Promise<I | null>;
  /** The pixels of every box are black in the image. */
  verify(img: I, boxes: readonly Box[]): Promise<boolean>;
  /**
   * The view (scroll, zoom, pixel ratio, viewport size) as it was when the layer was drawn and as it is after the capture
   * (probe). Different or unknown = the boxes may not sit on the pixels: drop the image. Optional only for the old fakes.
   */
  viewDrawn?(): string | null;
  viewProbed?(): string | null;
}

export const sameBoxes = (a: readonly Box[], b: readonly Box[]) =>
  a.length === b.length && a.every((x, i) => x.every((v, j) => v === b[i]![j]));

/** Mask, capture, re-check, unmask, verify. At most `tries` captures. Always removes the layer. */
export async function captureMasked<I>(io: VisionIo<I>, tries = 2): Promise<{ ok: true; img: I; boxes: Box[] } | { ok: false; reason: VisionFail }> {
  let last: VisionFail = "moved";
  for (let n = 0; n < tries; n++) {
    if ((await io.focus()) !== "none") return { ok: false, reason: "focused_secret" };
    const boxes = await io.draw();
    if (!boxes) { await io.remove(); return { ok: false, reason: "mask_failed" }; }
    let img: I | null = null;
    let again: Box[] | null = null;
    try {
      img = await io.capture();
      again = await io.probe(); // AFTER the capture, layer still up
    } finally {
      await io.remove();
    }
    if (!img) return { ok: false, reason: "capture_failed" };
    const viewMoved = io.viewDrawn !== undefined && io.viewProbed !== undefined && (io.viewDrawn() === null || io.viewDrawn() !== io.viewProbed());
    if (!again || viewMoved || !sameBoxes(boxes, again)) { last = "moved"; continue; } // moved or new boxes: draw again, capture again
    if (!(await io.verify(img, boxes))) return { ok: false, reason: "not_black" };
    return { ok: true, img, boxes };
  }
  return { ok: false, reason: last };
}

/**
 * Is this field one whose focus must stop a screenshot (browser autofill UI is outside the page)? By attributes only, no word
 * lists (owner decision 8 Dec 2026): a password type, an autocomplete token for a password / one-time code / card, or a
 * pin-like box (numeric input mode with a short maxlength). A frame / embed / object hides its own focus: counts as secret.
 */
export function secretFocus(f: { tag: string; type?: string; autocomplete?: string; inputmode?: string; maxlength?: string }): boolean {
  if (f.tag === "iframe" || f.tag === "frame" || f.tag === "embed" || f.tag === "object") return true;
  const type = (f.type ?? "").toLowerCase();
  const ac = (f.autocomplete ?? "").toLowerCase();
  if (type === "password" || /(^|\s)(cc-[a-z-]+|one-time-code|current-password|new-password)(\s|$)/.test(ac)) return true;
  const ml = Number(f.maxlength);
  return /^(numeric|decimal|tel)$/i.test(f.inputmode ?? "") && Number.isInteger(ml) && ml >= 1 && ml <= 8;
}

/**
 * Gate first: a page with a gate (captcha, OTP, payment, declaration ...) or a fill-first page (captcha + fields) is the
 * user's: no screenshot of it goes to a model (R4). Decided from the page's gate scan, before any capture.
 */
export const shotAllowed = (scan: { gates: readonly unknown[]; fillFirst: boolean }): boolean => scan.gates.length === 0 && !scan.fillFirst;

/** Longest side of a shot that leaves the worker (the server drops bigger ones). */
export const SHOT_MAX_EDGE = 1568;
/** Scale (<= 1) that brings a w x h capture to the longest edge `max`; 1 = leave as is. */
export const shotScale = (w: number, h: number, max = SHOT_MAX_EDGE): number => {
  const long = Math.max(w, h);
  return long > max && long > 0 ? max / long : 1;
};
/** The size after scaling and the pixel ratio that still maps the (CSS px) boxes onto it. */
export const scaledShot = (w: number, h: number, dpr: number, max = SHOT_MAX_EDGE): { w: number; h: number; dpr: number; scale: number } => {
  const k = shotScale(w, h, max);
  return k === 1 ? { w, h, dpr, scale: 1 } : { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)), dpr: dpr * k, scale: k };
};

/** Lean tab: how a JPEG shot is checked after the last encode: dark enough, and this far (px) in from a box edge (past a JPEG block edge). */
export const JPEG_BLACK = { inset: 8, max: 16 } as const;

/**
 * Lean tab: paint every mask box opaque black onto the picture that is about to be encoded (`d` = pixels per CSS px of THAT
 * picture). The page's own cover layer already made them black; this makes it so by construction, so a layer that did not
 * render in the capture (a dark theme, a late repaint) can never leave a field readable in the JPEG. The check after the
 * encode (`verifyBlack`, JPEG_BLACK) then looks at the bytes that leave.
 */
export function paintBoxes(g: { fillStyle: unknown; fillRect(x: number, y: number, w: number, h: number): void }, boxes: readonly Box[], d: number): void {
  g.fillStyle = "#000";
  for (const [x, y, w, h] of boxes) g.fillRect(Math.floor(x * d), Math.floor(y * d), Math.ceil(w * d) + 1, Math.ceil(h * d) + 1);
}

/**
 * Live run 8 (weather-hyderabad L1): after a saved step on a weather site the run made no act, no model call and no word for 90 s
 * (the harness called it stuck). Not proven which wait it was; one wait had no bound: the masked screenshot (a mask message to
 * the page and the capture), which the server's look waits for. A screenshot is optional ("any failure = no screenshot"), so
 * it now has a bound: past SHOT_WAIT_MS the snapshot goes alone and `late` runs (the mask is taken off).
 */
export const SHOT_WAIT_MS = 15_000;
export function inTime<T>(p: Promise<T>, ms: number, late?: () => void): Promise<T | undefined> {
  return new Promise((resolve) => {
    let over = false;
    const timer = setTimeout(() => { over = true; late?.(); resolve(undefined); }, ms);
    p.then((v) => { if (!over) { clearTimeout(timer); resolve(v); } }, () => { if (!over) { clearTimeout(timer); resolve(undefined); } });
  });
}
